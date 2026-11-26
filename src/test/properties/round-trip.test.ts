import * as assert from "assert";
import fc from "fast-check";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CodexParser } from "../../worker/parsers/codex.js";
import { ClaudeParser } from "../../worker/parsers/claude.js";
import { normalizeCodexTurn, normalizeClaudeTurn } from "../../worker/normalizer.js";
import type { ParseOutput } from "../../worker/parsers/types.js";
import type { RawCodexTurn, RawClaudeTurn } from "../../shared/types.js";

// Feature: token-tracking, Property 1: parse→normalize round-trip reproduces UsageRecords

suite("Parse + normalize round-trip property tests", () => {
  test("Property 1: Codex parse→normalize reproduces expected UsageRecords", async () => {
    const parser = new CodexParser();

    const turnArb = fc.record({
      input: fc.nat({ max: 100_000 }),
      cached: fc.nat({ max: 100_000 }),
      output: fc.nat({ max: 100_000 }),
      reasoning: fc.nat({ max: 100_000 }),
    }).map((t) => ({
      // Enforce constraints: cached <= input, reasoning <= output
      input: t.input + t.cached, // total input includes cached
      cached: t.cached,
      output: t.output + t.reasoning, // total output includes reasoning
      reasoning: t.reasoning,
      total: t.input + t.cached + t.output + t.reasoning,
    })).filter((t) => t.total > 0);

    await fc.assert(
      fc.asyncProperty(
        fc.array(turnArb, { minLength: 1, maxLength: 10 }),
        async (turns) => {
          const sessionId = "roundtrip-codex-session";
          const model = "gpt-5-codex";
          const effort = "ultra";

          // Build JSONL lines
          const lines: string[] = [];
          lines.push(JSON.stringify({
            type: "session_meta",
            payload: { id: sessionId, cwd: "/tmp", cli_version: "1.0.0" },
          }));
          lines.push(JSON.stringify({
            type: "turn_context",
            payload: { model, effort },
          }));

          const cumulative = {
            input: 0,
            cached: 0,
            output: 0,
            reasoning: 0,
            total: 0,
          };

          for (const turn of turns) {
            cumulative.input += turn.input;
            cumulative.cached += turn.cached;
            cumulative.output += turn.output;
            cumulative.reasoning += turn.reasoning;
            cumulative.total += turn.total;

            lines.push(JSON.stringify({
              type: "event_msg",
              payload: { type: "token_count" },
              timestamp: "2025-01-01T00:00:00Z",
              info: {
                last_token_usage: {
                  input_tokens: turn.input,
                  cached_input_tokens: turn.cached,
                  output_tokens: turn.output,
                  reasoning_output_tokens: turn.reasoning,
                  total_tokens: turn.total,
                },
                total_token_usage: {
                  input_tokens: cumulative.input,
                  cached_input_tokens: cumulative.cached,
                  output_tokens: cumulative.output,
                  reasoning_output_tokens: cumulative.reasoning,
                  total_tokens: cumulative.total,
                },
              },
            }));
          }

          // Write temp file
          const tmpFile = join(tmpdir(), `pbt-rt-codex-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`);
          writeFileSync(tmpFile, lines.join("\n"), "utf8");

          try {
            let output: ParseOutput | undefined;
            await parser.parse(
              { filePath: tmpFile, startOffset: 0, maxLineBytes: 1_000_000 },
              (batch) => { output = batch; },
            );
            assert.ok(output, "Parser should emit output");
            assert.strictEqual(output.rawTurns.length, turns.length, "Turn count mismatch");

            for (let i = 0; i < turns.length; i++) {
              const raw = output.rawTurns[i] as RawCodexTurn;
              const record = normalizeCodexTurn(raw);
              const expected = turns[i];

              assert.strictEqual(record.inputTokens, expected.input - expected.cached,
                `Turn ${i}: inputTokens expected ${expected.input - expected.cached}, got ${record.inputTokens}`);
              assert.strictEqual(record.outputTokens, expected.output - expected.reasoning,
                `Turn ${i}: outputTokens expected ${expected.output - expected.reasoning}, got ${record.outputTokens}`);
              assert.strictEqual(record.cacheReadTokens, expected.cached,
                `Turn ${i}: cacheReadTokens expected ${expected.cached}, got ${record.cacheReadTokens}`);
              assert.strictEqual(record.reasoningTokens, expected.reasoning,
                `Turn ${i}: reasoningTokens expected ${expected.reasoning}, got ${record.reasoningTokens}`);
              assert.strictEqual(record.cacheCreationTokens, 0,
                `Turn ${i}: cacheCreationTokens expected 0, got ${record.cacheCreationTokens}`);
              assert.strictEqual(record.effort, "ultra");
              assert.strictEqual(record.variantId, `${model} (ultra)`);
            }
          } finally {
            try { unlinkSync(tmpFile); } catch { /* ignore */ }
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  test("Property 1: Claude parse→normalize reproduces expected UsageRecords", async () => {
    const parser = new ClaudeParser();

    const turnArb = fc.record({
      input: fc.nat({ max: 100_000 }),
      output: fc.nat({ max: 100_000 }),
      cacheRead: fc.nat({ max: 100_000 }),
      cacheCreation: fc.nat({ max: 100_000 }),
    });

    await fc.assert(
      fc.asyncProperty(
        fc.array(turnArb, { minLength: 1, maxLength: 10 }),
        async (turns) => {
          const sessionId = "roundtrip-claude-session";
          const model = "claude-opus-4.7";

          // Build JSONL lines — each turn is a distinct assistant line with unique requestId
          const lines: string[] = [];
          for (let i = 0; i < turns.length; i++) {
            const turn = turns[i];
            lines.push(JSON.stringify({
              type: "assistant",
              sessionId,
              requestId: `req-${i}`,
              timestamp: "2025-01-01T00:00:00Z",
              message: {
                model,
                output_config: { effort: "xhigh" },
                usage: {
                  input_tokens: turn.input,
                  output_tokens: turn.output,
                  cache_read_input_tokens: turn.cacheRead,
                  cache_creation_input_tokens: turn.cacheCreation,
                },
                content: [],
              },
            }));
          }

          // Write temp file
          const tmpFile = join(tmpdir(), `pbt-rt-claude-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`);
          writeFileSync(tmpFile, lines.join("\n"), "utf8");

          try {
            let output: ParseOutput | undefined;
            await parser.parse(
              { filePath: tmpFile, startOffset: 0, maxLineBytes: 1_000_000 },
              (batch) => { output = batch; },
            );
            assert.ok(output, "Parser should emit output");
            assert.strictEqual(output.rawTurns.length, turns.length, "Turn count mismatch");

            for (let i = 0; i < turns.length; i++) {
              const raw = output.rawTurns[i] as RawClaudeTurn;
              const record = normalizeClaudeTurn(raw);
              const expected = turns[i];

              assert.strictEqual(record.inputTokens, expected.input,
                `Turn ${i}: inputTokens expected ${expected.input}, got ${record.inputTokens}`);
              assert.strictEqual(record.outputTokens, expected.output,
                `Turn ${i}: outputTokens expected ${expected.output}, got ${record.outputTokens}`);
              assert.strictEqual(record.cacheReadTokens, expected.cacheRead,
                `Turn ${i}: cacheReadTokens expected ${expected.cacheRead}, got ${record.cacheReadTokens}`);
              assert.strictEqual(record.cacheCreationTokens, expected.cacheCreation,
                `Turn ${i}: cacheCreationTokens expected ${expected.cacheCreation}, got ${record.cacheCreationTokens}`);
              assert.strictEqual(record.reasoningTokens, 0,
                `Turn ${i}: reasoningTokens expected 0, got ${record.reasoningTokens}`);
              assert.strictEqual(record.effort, "xhigh");
              assert.strictEqual(record.variantId, `${model} (xhigh)`);
            }
          } finally {
            try { unlinkSync(tmpFile); } catch { /* ignore */ }
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

suite("Claude 1-hour cache writes", () => {
  test("the 1-hour share of cache writes is carried onto the record", async () => {
    // Claude Code logs cache writes split by TTL; the 1-hour ones bill at 2x
    // input instead of 1.25x. Pricing every write at 1.25x came out $1.40 low
    // on one real day of Opus 5.5 usage.
    const line = JSON.stringify({
      type: "assistant",
      sessionId: "s-1h",
      requestId: "req-1h",
      timestamp: "2026-11-26T00:00:00Z",
      message: {
        model: "claude-opus-5-5",
        usage: {
          input_tokens: 10,
          output_tokens: 20,
          cache_read_input_tokens: 30,
          cache_creation_input_tokens: 5_000,
          cache_creation: { ephemeral_5m_input_tokens: 1_000, ephemeral_1h_input_tokens: 4_000 },
        },
        content: [],
      },
    });
    const tmpFile = join(tmpdir(), `claude-1h-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`);
    writeFileSync(tmpFile, `${line}\n`, "utf8");
    try {
      let output: ParseOutput | undefined;
      await new ClaudeParser().parse(
        { filePath: tmpFile, startOffset: 0, maxLineBytes: 1_000_000 },
        (batch) => { output = batch; },
      );
      assert.ok(output);
      const record = normalizeClaudeTurn(output.rawTurns[0] as RawClaudeTurn);
      assert.strictEqual(record.cacheCreationTokens, 5_000, "the 1-hour share stays inside the writes bucket");
      assert.strictEqual(record.cacheCreation1hTokens, 4_000);
    } finally {
      unlinkSync(tmpFile);
    }
  });
});
