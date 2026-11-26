import type { Database } from "sql.js";
import type {
  DiagnosticsReport,
  FolderDayCostComparison,
  FolderDayMismatchDiagnostic,
  LongContextDiagnosticRow,
  PricingDiagnostics,
  ReconciliationMismatchDiagnostic,
} from "../shared/protocol.js";
import type { FileContribution } from "../shared/storeTypes.js";
import type { CumulativeTotals } from "../shared/types.js";
import { localDayFromMs } from "../shared/time.js";
import { LONG_CONTEXT_THRESHOLD_TOKENS, PricingEngine } from "./pricing.js";
import { codexOpeningTokens } from "./parsers/codex.js";
import { aggregateIntegrity, warnings } from "./store/queries.js";
import { timeline } from "./timeline.js";

type SqlValue = number | string | Uint8Array | null;

const MAX_DIAGNOSTIC_ROWS = 20;

export function buildDiagnosticsReport(
  db: Database,
  pricing: PricingEngine,
  pricingAudit: PricingDiagnostics,
): DiagnosticsReport {
  const folderDay = folderDayDiagnostics(db);
  return {
    generatedAtUtc: Date.now(),
    aggregate: {
      valid: aggregateIntegrity(db).valid,
      fallbackCount: metaNumber(db, "aggregate_fallback_count"),
      algorithmVersion: metaString(db, "aggregate_algorithm_version"),
    },
    pricing: { ...pricingAudit, unmappedModels: warnings(db).unmappedModels },
    longContext: longContextDiagnostics(db, pricing),
    crossingMidnightSessions: crossingMidnightSessions(db),
    folderDayComparison: folderDay.comparison,
    folderDayMismatches: folderDay.mismatches,
    reconciliation: reconciliationDiagnostics(db),
    ingestion: {
      malformedLineCount: metaNumber(db, "malformed_line_count"),
      oversizedLineCount: metaNumber(db, "oversized_line_count"),
      oversizedRecoveredCount: metaNumber(db, "oversized_recovered_count"),
      lostUsageLineCount: metaNumber(db, "lost_usage_line_count"),
    },
    timing: timeline(),
    retention: {
      schemaVersion: metaNumber(db, "schema_version"),
      retainedFromDay: metaString(db, "raw_retained_from_day"),
      rawRecordCount: Number(db.exec("SELECT COUNT(*) FROM usage_record")[0]?.values[0]?.[0] ?? 0),
    },
  };
}

function longContextDiagnostics(db: Database, pricing: PricingEngine): DiagnosticsReport["longContext"] {
  const rows = db.exec(
    `SELECT source, session_id, model,
            MAX(context_used_tokens) as max_context_used_tokens,
            COUNT(*) as turns
     FROM usage_record
     WHERE context_used_tokens IS NOT NULL
       AND context_used_tokens > ?
     GROUP BY source, session_id, model`,
    [LONG_CONTEXT_THRESHOLD_TOKENS],
  );

  const applied = new Map<string, LongContextDiagnosticRow>();
  const missingRates = new Map<string, LongContextDiagnosticRow>();

  if (rows.length > 0) {
    for (const row of rows[0].values) {
      const model = str(row[2]);
      const maxContext = num(row[3]);
      const turns = num(row[4]);
      const status = pricing.longContextStatus(model, maxContext);
      const target = status.applied ? applied : missingRates;
      const key = status.applied ? `${model}\0${status.effectiveModel}` : model;
      const existing = target.get(key);
      if (existing) {
        existing.sessions++;
        existing.turns += turns;
        existing.maxContextUsedTokens = Math.max(existing.maxContextUsedTokens, maxContext);
      } else {
        target.set(key, {
          model,
          effectiveModel: status.applied ? status.effectiveModel : undefined,
          sessions: 1,
          turns,
          maxContextUsedTokens: maxContext,
        });
      }
    }
  }

  return {
    thresholdTokens: LONG_CONTEXT_THRESHOLD_TOKENS,
    applied: sortedRows([...applied.values()]),
    missingRates: sortedRows([...missingRates.values()]),
  };
}

function crossingMidnightSessions(db: Database): DiagnosticsReport["crossingMidnightSessions"] {
  const rows = db.exec(
    `SELECT source, session_id, workspace, first_ts_utc, last_ts_utc, total_tokens, cost_usd
     FROM session_aggregate
     ORDER BY cost_usd DESC`,
  );
  if (rows.length === 0) {
    return [];
  }

  const result: DiagnosticsReport["crossingMidnightSessions"] = [];
  for (const row of rows[0].values) {
    const firstDay = localDayFromMs(num(row[3]));
    const lastDay = localDayFromMs(num(row[4]));
    if (firstDay === lastDay) {
      continue;
    }
    result.push({
      source: sourceOf(row[0]),
      sessionId: str(row[1]),
      workspace: str(row[2]),
      firstDay,
      lastDay,
      totalTokens: num(row[5]),
      costUsd: num(row[6]),
    });
    if (result.length >= MAX_DIAGNOSTIC_ROWS) {
      break;
    }
  }
  return result;
}

function folderDayDiagnostics(db: Database): {
  comparison: FolderDayCostComparison[];
  mismatches: FolderDayMismatchDiagnostic[];
} {
  const eventCostByDay = new Map<string, number>();
  const folderCostByDay = new Map<string, number>();
  const mismatches: FolderDayMismatchDiagnostic[] = [];
  const rows = db.exec(
    `SELECT c.file_path, r.day_local, SUM(r.cost_usd)
     FROM file_cursor c
     JOIN usage_record r ON r.file_id = c.file_id
     WHERE c.source = 'codex'
     GROUP BY c.file_path, r.day_local`,
  );

  const files = new Map<string, { folderDay: string; eventDays: Set<string>; costUsd: number }>();
  for (const row of rows[0]?.values ?? []) {
    const filePath = str(row[0]);
    const eventDay = str(row[1]);
    const cost = num(row[2]);
    const folderDay = codexFolderDay(filePath);
    if (!folderDay) { continue; }
    const file = files.get(filePath) ?? { folderDay, eventDays: new Set<string>(), costUsd: 0 };
    file.eventDays.add(eventDay);
    file.costUsd += cost;
    files.set(filePath, file);
    eventCostByDay.set(eventDay, (eventCostByDay.get(eventDay) ?? 0) + cost);
    folderCostByDay.set(folderDay, (folderCostByDay.get(folderDay) ?? 0) + cost);
  }
  for (const [filePath, file] of files) {
    if ([...file.eventDays].some((day) => day !== file.folderDay)) {
      mismatches.push({
        filePath,
        folderDay: file.folderDay,
        eventDays: [...file.eventDays].sort(),
        costUsd: file.costUsd,
      });
    }
  }

  const days = new Set([...eventCostByDay.keys(), ...folderCostByDay.keys()]);
  const comparison = [...days].map((day) => {
    const eventCostUsd = eventCostByDay.get(day) ?? 0;
    const folderCostUsd = folderCostByDay.get(day) ?? 0;
    return {
      day,
      eventCostUsd,
      folderCostUsd,
      deltaUsd: eventCostUsd - folderCostUsd,
    };
  }).sort((a, b) => b.day.localeCompare(a.day));

  return {
    comparison: comparison.slice(0, MAX_DIAGNOSTIC_ROWS),
    mismatches: mismatches
      .sort((a, b) => b.costUsd - a.costUsd)
      .slice(0, MAX_DIAGNOSTIC_ROWS),
  };
}

function reconciliationDiagnostics(db: Database): DiagnosticsReport["reconciliation"] {
  const rows = db.exec(
    `SELECT file_path, running_totals, contribution, recent_req_ids
     FROM file_cursor
     WHERE source = 'codex'`,
  );

  let checkedSessions = 0;
  const mismatches: ReconciliationMismatchDiagnostic[] = [];

  if (rows.length > 0) {
    for (const row of rows[0].values) {
      const filePath = str(row[0]);
      const runningTotals = parseRunningTotals(str(row[1]));
      const contribution = parseContribution(str(row[2]));
      if (!runningTotals || !contribution) {
        continue;
      }
      // A continuation rollout's counter starts from its parent's total, which
      // this file was never charged for.
      const openingTokens = codexOpeningTokens(parseStringArray(str(row[3])));

      for (const [sessionId, total] of Object.entries(runningTotals)) {
        const ingested = contribution.sessions
          .filter((session) => session.source === "codex" && session.sessionId === sessionId)
          .reduce((sum, session) => sum + rawTotalFromContribution(session.sums), 0);
        if (ingested === 0) {
          continue;
        }
        checkedSessions++;
        const finalTotal = total.inputTokens + total.outputTokens - openingTokens;
        const delta = ingested - finalTotal;
        if (delta !== 0) {
          mismatches.push({
            filePath,
            sessionId,
            finalTotalTokens: finalTotal,
            ingestedTotalTokens: ingested,
            deltaTokens: delta,
          });
        }
      }
    }
  }

  return {
    checkedSessions,
    mismatches: mismatches
      .sort((a, b) => Math.abs(b.deltaTokens) - Math.abs(a.deltaTokens))
      .slice(0, MAX_DIAGNOSTIC_ROWS),
  };
}

function rawTotalFromContribution(sums: CumulativeTotals): number {
  return sums.inputTokens + sums.cacheReadTokens + sums.outputTokens + sums.reasoningTokens;
}

function codexFolderDay(filePath: string): string | undefined {
  const parts = filePath.split(/[\\/]+/);
  for (let i = 0; i < parts.length - 2; i++) {
    if (/^\d{4}$/.test(parts[i]) && /^\d{2}$/.test(parts[i + 1]) && /^\d{2}$/.test(parts[i + 2])) {
      return `${parts[i]}-${parts[i + 1]}-${parts[i + 2]}`;
    }
  }
  return undefined;
}

function parseContribution(raw: string): FileContribution | undefined {
  try {
    return JSON.parse(raw) as FileContribution;
  } catch {
    return undefined;
  }
}

function parseRunningTotals(raw: string): Record<string, CumulativeTotals> | undefined {
  try {
    return JSON.parse(raw) as Record<string, CumulativeTotals>;
  } catch {
    return undefined;
  }
}

function parseStringArray(raw: string): string[] | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : undefined;
  } catch {
    return undefined;
  }
}

function sortedRows(rows: LongContextDiagnosticRow[]): LongContextDiagnosticRow[] {
  return rows
    .sort((a, b) => b.maxContextUsedTokens - a.maxContextUsedTokens || b.turns - a.turns)
    .slice(0, MAX_DIAGNOSTIC_ROWS);
}

function metaString(db: Database, key: string): string | undefined {
  const result = db.exec("SELECT value FROM meta WHERE key = ?", [key]);
  const value = result[0]?.values[0]?.[0];
  return typeof value === "string" ? value : undefined;
}

function metaNumber(db: Database, key: string): number {
  return Number(metaString(db, key) ?? 0);
}

function sourceOf(value: SqlValue): "codex" | "claude" {
  return value === "claude" ? "claude" : "codex";
}

function num(v: SqlValue): number {
  return typeof v === "number" ? v : 0;
}

function str(v: SqlValue): string {
  return typeof v === "string" ? v : "";
}
