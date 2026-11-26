/**
 * Files behind the Codex spend guard, all under `$CODEX_HOME` (`~/.codex`):
 *
 *   hooks.json                    Codex's own hook config; one entry is ours
 *   token-watch/codex-guard.js    the hook script, copied from the extension
 *   token-watch/spend.json        spent budgets, rewritten on every evaluation
 *
 * Nothing is written for anyone who has not installed the guard.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { randomUUID } from "crypto";
import type { CodexSpendBlock } from "../shared/costAlerts";
import { CODEX_SPEND_SNAPSHOT_VERSION, type CodexSpendSnapshot } from "../shared/codexGuard";
import { localeTag, translate, type AppLanguage } from "../shared/i18n";

export const GUARD_DIR_NAME = "token-watch";
export const GUARD_SCRIPT_NAME = "codex-guard.js";
export const SPEND_FILE_NAME = "spend.json";
const HOOK_EVENT = "UserPromptSubmit";
const HOOK_TIMEOUT_SECONDS = 10;

export function codexHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
}

export function guardPaths(codexHome: string) {
  const dir = path.join(codexHome, GUARD_DIR_NAME);
  return {
    dir,
    script: path.join(dir, GUARD_SCRIPT_NAME),
    spend: path.join(dir, SPEND_FILE_NAME),
    hooks: path.join(codexHome, "hooks.json"),
  };
}

export function isGuardInstalled(codexHome: string): boolean {
  return fs.existsSync(guardPaths(codexHome).script);
}

/** Forward slashes and quotes, so the same command runs under every shell Codex uses. */
export function guardCommand(scriptPath: string): string {
  return `node "${scriptPath.replace(/\\/g, "/")}"`;
}

function isGuardHandler(handler: unknown): boolean {
  const command = (handler as { command?: unknown } | null)?.command;
  return typeof command === "string"
    && command.replace(/\\/g, "/").includes(`/${GUARD_DIR_NAME}/${GUARD_SCRIPT_NAME}`);
}

/** `hooks.json` with exactly one guard entry, everything else left as it was. */
export function withGuardHook(config: unknown, command: string): Record<string, unknown> {
  const base = withoutGuardHook(config);
  const hooks = { ...(base.hooks as Record<string, unknown> | undefined) };
  const groups = Array.isArray(hooks[HOOK_EVENT]) ? [...(hooks[HOOK_EVENT] as unknown[])] : [];
  groups.push({ hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_SECONDS }] });
  hooks[HOOK_EVENT] = groups;
  return { ...base, hooks };
}

/** `hooks.json` with the guard entry removed and nothing else touched. */
export function withoutGuardHook(config: unknown): Record<string, unknown> {
  if (config === undefined) { return {}; }
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("hooks.json is not a JSON object.");
  }
  const base = { ...(config as Record<string, unknown>) };
  if (base.hooks === undefined) { return base; }
  if (!base.hooks || typeof base.hooks !== "object" || Array.isArray(base.hooks)) {
    throw new Error("hooks.json has a \"hooks\" value that is not an object.");
  }
  const hooks = { ...(base.hooks as Record<string, unknown>) };
  const groups = hooks[HOOK_EVENT];
  if (Array.isArray(groups)) {
    const kept = groups.flatMap((group) => {
      const handlers = (group as { hooks?: unknown } | null)?.hooks;
      if (!Array.isArray(handlers) || !handlers.some(isGuardHandler)) { return [group]; }
      const rest = handlers.filter((handler) => !isGuardHandler(handler));
      return rest.length > 0 ? [{ ...(group as object), hooks: rest }] : [];
    });
    if (kept.length > 0) {
      hooks[HOOK_EVENT] = kept;
    } else {
      delete hooks[HOOK_EVENT];
    }
  }
  base.hooks = hooks;
  return base;
}

function readHooksConfig(file: string): unknown {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") { return undefined; }
    throw error;
  }
  if (!text.trim()) { return undefined; }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON; fix or remove it first.`);
  }
}

/** Write through a temporary file so a reader never sees half a file. */
export function writeFileAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, content);
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

export function installCodexGuard(codexHome: string, guardSource: string): void {
  const paths = guardPaths(codexHome);
  const config = withGuardHook(readHooksConfig(paths.hooks), guardCommand(paths.script));
  const hadScript = fs.existsSync(paths.script);
  writeFileAtomic(paths.script, fs.readFileSync(guardSource, "utf8"));
  try {
    writeFileAtomic(paths.hooks, `${JSON.stringify(config, null, 2)}\n`);
  } catch (error) {
    // The script alone reads as installed and would stop every later attempt.
    if (!hadScript) { fs.rmSync(paths.script, { force: true }); }
    throw error;
  }
}

export function uninstallCodexGuard(codexHome: string): void {
  const paths = guardPaths(codexHome);
  const current = readHooksConfig(paths.hooks);
  if (current !== undefined) {
    writeFileAtomic(paths.hooks, `${JSON.stringify(withoutGuardHook(current), null, 2)}\n`);
  }
  fs.rmSync(paths.script, { force: true });
  fs.rmSync(paths.spend, { force: true });
}

/** Keep an installed hook script in step with the running extension. */
export function refreshInstalledGuard(codexHome: string, guardSource: string): void {
  const paths = guardPaths(codexHome);
  if (!fs.existsSync(paths.script)) { return; }
  const next = fs.readFileSync(guardSource, "utf8");
  if (fs.readFileSync(paths.script, "utf8") !== next) {
    writeFileAtomic(paths.script, next);
  }
}

/** Why the prompt was refused, as the hook will show it. */
export function codexGuardMessage(block: CodexSpendBlock, language: AppLanguage): string {
  const periodKey = block.period === "day" ? "alerts.daily" : block.period === "week" ? "alerts.weekly" : "alerts.monthly";
  return translate(language, "guard.blocked", {
    period: translate(language, periodKey),
    cost: `$${block.costUsd.toFixed(2)}`,
    budget: `$${block.budgetUsd.toFixed(2)}`,
    until: new Intl.DateTimeFormat(localeTag(language), { dateStyle: "medium", timeStyle: "short" }).format(block.periodEndUtc),
  });
}

/** Record the spent budgets for the hook. Does nothing until the guard is installed. */
export function publishCodexSpendBlocks(
  codexHome: string,
  blocks: CodexSpendBlock[],
  message: (block: CodexSpendBlock) => string,
  nowUtc = Date.now(),
): void {
  if (!isGuardInstalled(codexHome)) { return; }
  const snapshot: CodexSpendSnapshot = {
    version: CODEX_SPEND_SNAPSHOT_VERSION,
    writtenAtUtc: nowUtc,
    blocks: blocks.map((block) => ({ ...block, message: message(block) })),
  };
  writeFileAtomic(guardPaths(codexHome).spend, `${JSON.stringify(snapshot)}\n`);
}
