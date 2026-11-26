import * as assert from "node:assert";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { codexSpendBlocks, periodEnd, validateCostAlertRules } from "../../shared/costAlerts.js";
import { codexGuardDecision, codexGuardOutput } from "../../shared/codexGuard.js";
import {
  codexGuardMessage,
  guardCommand,
  guardPaths,
  installCodexGuard,
  isGuardInstalled,
  publishCodexSpendBlocks,
  refreshInstalledGuard,
  uninstallCodexGuard,
  withGuardHook,
  withoutGuardHook,
} from "../../host/codexGuardFiles.js";
import type { CostAlertRule } from "../../shared/protocol.js";
import type { DailyAggregate } from "../../shared/storeTypes.js";
import { localDay } from "../../shared/time.js";

const GUARD_COMMAND = guardCommand("/home/u/.codex/token-watch/codex-guard.js");

suite("Codex spend guard", () => {
  test("only Codex rules may block, and a rule that does not block stays as it was", () => {
    assert.deepStrictEqual(validateCostAlertRules([
      { id: "block", period: "day", source: "codex", budgetUsd: 5, blockCodex: true },
      { id: "off", period: "week", source: "codex", budgetUsd: 5, blockCodex: false },
    ]), [
      { id: "block", period: "day", source: "codex", budgetUsd: 5, blockCodex: true },
      { id: "off", period: "week", source: "codex", budgetUsd: 5 },
    ]);
    assert.throws(() => validateCostAlertRules([
      { id: "all", period: "day", source: "all", budgetUsd: 5, blockCodex: true },
    ]), /only block Codex/);
    assert.throws(() => validateCostAlertRules([
      { id: "claude", period: "day", source: "claude", budgetUsd: 5, blockCodex: true },
    ]), /only block Codex/);
    assert.throws(() => validateCostAlertRules([
      { id: "bad", period: "day", source: "codex", budgetUsd: 5, blockCodex: "yes" },
    ]), /invalid block setting/);
  });

  test("a period ends at the next local day, Monday, or first of the month", () => {
    const wednesday = new Date(2026, 6, 15, 14, 30);
    assert.strictEqual(periodEnd("day", wednesday).getTime(), new Date(2026, 6, 16).getTime());
    assert.strictEqual(periodEnd("week", wednesday).getTime(), new Date(2026, 6, 20).getTime());
    assert.strictEqual(periodEnd("month", wednesday).getTime(), new Date(2026, 7, 1).getTime());
    assert.strictEqual(periodEnd("month", new Date(2026, 11, 31, 23)).getTime(), new Date(2027, 0, 1).getTime());
  });

  test("blocks from the exact budget, only for blocking Codex rules, counting only Codex spend", () => {
    const now = new Date(2026, 6, 15, 12);
    const rules: CostAlertRule[] = [
      { id: "at", period: "day", source: "codex", budgetUsd: 10, blockCodex: true },
      { id: "under", period: "day", source: "codex", budgetUsd: 10.01, blockCodex: true },
      { id: "warn-only", period: "day", source: "codex", budgetUsd: 1 },
      { id: "all", period: "day", source: "all", budgetUsd: 1, blockCodex: true },
    ];
    const blocks = codexSpendBlocks(rules, [row(now, 10, "codex"), row(now, 50, "claude")], now);
    assert.deepStrictEqual(blocks, [{
      ruleId: "at",
      period: "day",
      budgetUsd: 10,
      costUsd: 10,
      periodEndUtc: new Date(2026, 6, 16).getTime(),
    }]);
  });

  test("the hook blocks until the period ends, however old the snapshot is", () => {
    const periodEndUtc = Date.UTC(2026, 6, 16);
    const snapshot = {
      version: 1,
      writtenAtUtc: Date.UTC(2020, 0, 1),
      blocks: [{ ruleId: "a", period: "day", budgetUsd: 10, costUsd: 11, periodEndUtc, message: "Blocked: $11 / $10" }],
    };
    assert.deepStrictEqual(codexGuardDecision(snapshot, periodEndUtc - 1), { decision: "block", reason: "Blocked: $11 / $10" });
    assert.strictEqual(codexGuardDecision(snapshot, periodEndUtc), undefined);
    assert.strictEqual(codexGuardDecision({ ...snapshot, blocks: [] }, 0), undefined);
    assert.strictEqual(codexGuardDecision({ ...snapshot, version: 2 }, 0), undefined);
    assert.strictEqual(codexGuardDecision({ version: 1, blocks: [null, { periodEndUtc: "soon" }] }, 0), undefined);
    assert.strictEqual(codexGuardDecision("nope", 0), undefined);
    assert.ok(codexGuardDecision({ ...snapshot, blocks: [{ periodEndUtc }] }, 0)?.reason);
  });

  test("the hook prints nothing when the snapshot is missing or unreadable", () => {
    const dir = tempDir();
    const file = path.join(dir, "spend.json");
    assert.strictEqual(codexGuardOutput(file, 0), "");
    fs.writeFileSync(file, "{half");
    assert.strictEqual(codexGuardOutput(file, 0), "");
    fs.writeFileSync(file, JSON.stringify({ version: 1, writtenAtUtc: 0, blocks: [{ periodEndUtc: 10, message: "stop" }] }));
    assert.deepStrictEqual(JSON.parse(codexGuardOutput(file, 5)), { decision: "block", reason: "stop" });
  });

  test("the hook command uses forward slashes and survives spaces in the path", () => {
    assert.strictEqual(
      guardCommand("C:\\Users\\A B\\.codex\\token-watch\\codex-guard.js"),
      "node \"C:/Users/A B/.codex/token-watch/codex-guard.js\"",
    );
  });

  test("adding the hook keeps every other hook and never adds it twice", () => {
    const other = { hooks: [{ type: "command", command: "echo other" }] };
    const existing = {
      note: "kept",
      hooks: { SessionStart: [other], UserPromptSubmit: [other] },
    };
    const once = withGuardHook(existing, GUARD_COMMAND);
    const twice = withGuardHook(once, GUARD_COMMAND);
    assert.deepStrictEqual(twice, once);
    assert.deepStrictEqual(once, {
      note: "kept",
      hooks: {
        SessionStart: [other],
        UserPromptSubmit: [other, { hooks: [{ type: "command", command: GUARD_COMMAND, timeout: 10 }] }],
      },
    });
    assert.deepStrictEqual(withGuardHook(undefined, GUARD_COMMAND), {
      hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: GUARD_COMMAND, timeout: 10 }] }] },
    });
  });

  test("removing the hook takes only the guard, even from a shared group", () => {
    const shared = {
      matcher: "x",
      hooks: [
        { type: "command", command: "echo other" },
        { type: "command", command: "node \"C:\\Users\\a\\.codex\\token-watch\\codex-guard.js\"" },
      ],
    };
    assert.deepStrictEqual(withoutGuardHook({ hooks: { UserPromptSubmit: [shared] } }), {
      hooks: { UserPromptSubmit: [{ matcher: "x", hooks: [{ type: "command", command: "echo other" }] }] },
    });
    assert.deepStrictEqual(withoutGuardHook(withGuardHook({ hooks: { Stop: [] } }, GUARD_COMMAND)), { hooks: { Stop: [] } });
    assert.throws(() => withoutGuardHook([]), /not a JSON object/);
    assert.throws(() => withoutGuardHook({ hooks: [] }), /not an object/);
  });

  test("install, publish, refresh, and uninstall work on a real Codex home", () => {
    const home = tempDir();
    const source = path.join(tempDir(), "codex-guard.js");
    fs.writeFileSync(source, "// v1");
    const paths = guardPaths(home);
    const block = { ruleId: "a", period: "day" as const, budgetUsd: 1, costUsd: 2, periodEndUtc: Date.now() + 60_000 };

    publishCodexSpendBlocks(home, [block], () => "blocked");
    assert.strictEqual(fs.existsSync(paths.spend), false, "nothing is written before the guard is installed");

    fs.writeFileSync(paths.hooks, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo stop" }] }] } }));
    installCodexGuard(home, source);
    assert.ok(isGuardInstalled(home));
    const hooks = JSON.parse(fs.readFileSync(paths.hooks, "utf8"));
    assert.deepStrictEqual(Object.keys(hooks.hooks).sort(), ["Stop", "UserPromptSubmit"]);
    assert.strictEqual(hooks.hooks.UserPromptSubmit[0].hooks[0].command, guardCommand(paths.script));

    publishCodexSpendBlocks(home, [block], () => "blocked");
    assert.deepStrictEqual(JSON.parse(codexGuardOutput(paths.spend, Date.now())), { decision: "block", reason: "blocked" });
    publishCodexSpendBlocks(home, [], () => "blocked");
    assert.strictEqual(codexGuardOutput(paths.spend, Date.now()), "");

    fs.writeFileSync(source, "// v2");
    refreshInstalledGuard(home, source);
    assert.strictEqual(fs.readFileSync(paths.script, "utf8"), "// v2");

    uninstallCodexGuard(home);
    assert.strictEqual(fs.existsSync(paths.script), false);
    assert.strictEqual(fs.existsSync(paths.spend), false);
    assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(paths.hooks, "utf8")).hooks), ["Stop"]);
    refreshInstalledGuard(home, source);
    assert.strictEqual(fs.existsSync(paths.script), false, "refresh never installs");
  });

  test("install refuses to overwrite a hooks.json it cannot read", () => {
    const home = tempDir();
    const source = path.join(home, "src.js");
    fs.writeFileSync(source, "// guard");
    fs.writeFileSync(guardPaths(home).hooks, "{ broken");
    assert.throws(() => installCodexGuard(home, source), /not valid JSON/);
    assert.strictEqual(fs.readFileSync(guardPaths(home).hooks, "utf8"), "{ broken");
    assert.strictEqual(isGuardInstalled(home), false);
  });

  test("the block message names the spend, the budget, and the user's language", () => {
    const block = { ruleId: "a", period: "week" as const, budgetUsd: 20, costUsd: 21.5, periodEndUtc: Date.UTC(2026, 6, 20) };
    const en = codexGuardMessage(block, "en");
    assert.ok(en.includes("$21.50") && en.includes("$20.00") && en.includes("Weekly"), en);
    assert.ok(codexGuardMessage(block, "vi").includes("Hàng tuần"));
  });
});

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "token-watch-guard-"));
}

function row(now: Date, costUsd: number, source: "codex" | "claude"): DailyAggregate {
  return {
    day: localDay(now),
    source,
    variantId: "gpt-5",
    baseModel: "gpt-5",
    workspace: "",
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    turns: 1,
    costUsd,
    unknownCostTurns: 0,
  } as DailyAggregate;
}
