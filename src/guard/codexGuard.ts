/**
 * Codex `UserPromptSubmit` hook installed by "Token Watch: Install Codex Guard".
 *
 * Runs outside VS Code, copied next to the `spend.json` the extension writes.
 * It must never fail closed: any error prints nothing and Codex carries on.
 */
import * as path from "path";
import { codexGuardOutput } from "../shared/codexGuard";

process.stdin.resume();
process.stdin.on("end", () => {
  try {
    process.stdout.write(codexGuardOutput(path.join(__dirname, "spend.json"), Date.now()));
  } catch {
    // Allow the prompt.
  }
});
