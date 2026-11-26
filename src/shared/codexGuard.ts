/**
 * Codex spend guard: what Token Watch hands a Codex `UserPromptSubmit` hook.
 *
 * The extension writes the spent budgets to `spend.json`; the hook script reads
 * it before every prompt and refuses the prompt while a block is in force.
 * Anything unexpected — no file, a file it cannot parse — lets the prompt
 * through, because a broken guard must never lock Codex.
 *
 * Spend never falls within a period, so a block stays valid however old the
 * file is, until its period ends.
 *
 * This module MUST NOT import `vscode`: it is bundled into the hook script.
 */
import * as fs from "fs";
import type { CodexSpendBlock } from "./costAlerts";

export const CODEX_SPEND_SNAPSHOT_VERSION = 1;

export interface GuardedSpendBlock extends CodexSpendBlock {
  /** Shown to the user when the prompt is refused, in their language. */
  message: string;
}

export interface CodexSpendSnapshot {
  version: typeof CODEX_SPEND_SNAPSHOT_VERSION;
  writtenAtUtc: number;
  blocks: GuardedSpendBlock[];
}

export interface CodexGuardDecision {
  decision: "block";
  reason: string;
}

export function codexGuardDecision(snapshot: unknown, nowUtc: number): CodexGuardDecision | undefined {
  if (!snapshot || typeof snapshot !== "object") { return undefined; }
  const { version, blocks } = snapshot as Partial<CodexSpendSnapshot>;
  if (version !== CODEX_SPEND_SNAPSHOT_VERSION || !Array.isArray(blocks)) { return undefined; }

  const active = blocks.find((block) =>
    Boolean(block) && isFiniteNumber(block.periodEndUtc) && block.periodEndUtc > nowUtc,
  );
  if (!active) { return undefined; }
  const reason = typeof active.message === "string" && active.message.trim()
    ? active.message
    : "Token Watch: the Codex spend limit has been reached.";
  return { decision: "block", reason };
}

/** What the hook prints on stdout: the block decision, or nothing to allow. */
export function codexGuardOutput(spendFile: string, nowUtc: number): string {
  let snapshot: unknown;
  try {
    snapshot = JSON.parse(fs.readFileSync(spendFile, "utf8"));
  } catch {
    return "";
  }
  const decision = codexGuardDecision(snapshot, nowUtc);
  return decision ? JSON.stringify(decision) : "";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
