import * as assert from "node:assert";
import * as vscode from "vscode";
import {
  COST_ALERT_LEVELS,
  acknowledgeThrough,
  earliestPeriodStart,
  pendingCostAlerts,
  periodKey,
  periodStart,
  pruneAcknowledgements,
  validateCostAlertRules,
  type CodexSpendBlock,
  type CostAlertAcknowledgement,
} from "../../shared/costAlerts.js";
import type { AnalyticsQuery, AnalyticsResult, CostAlertRule } from "../../shared/protocol.js";
import type { DailyAggregate } from "../../shared/storeTypes.js";
import { localDay } from "../../shared/time.js";
import {
  COST_ALERT_ACKS_STORAGE_KEY,
  COST_ALERT_RULES_STORAGE_KEY,
  CostAlertController,
  type CostAlertCoordinator,
} from "../../host/CostAlertController.js";

suite("Cost threshold alerts", () => {
  test("validates positive budgets, IDs, periods, and duplicate period/budget pairs", () => {
    assert.deepStrictEqual(validateCostAlertRules([
      { id: "daily-1", period: "day", source: "all", budgetUsd: 10 },
      { id: "weekly-1", period: "week", source: "codex", budgetUsd: 10 },
    ]), [
      { id: "daily-1", period: "day", source: "all", budgetUsd: 10 },
      { id: "weekly-1", period: "week", source: "codex", budgetUsd: 10 },
    ]);

    assert.throws(() => validateCostAlertRules([{ id: "bad id", period: "day", budgetUsd: 10 }]), /invalid ID/);
    assert.throws(() => validateCostAlertRules([{ id: "bad-budget", period: "day", budgetUsd: 0 }]), /greater than/);
    assert.throws(() => validateCostAlertRules([{ id: "bad-period", period: "year", budgetUsd: 10 }]), /invalid period/);
    assert.throws(() => validateCostAlertRules([{ id: "bad-source", period: "day", source: "other", budgetUsd: 10 }]), /invalid source/);
    assert.throws(() => validateCostAlertRules([
      { id: "one", period: "month", source: "all", budgetUsd: 25 },
      { id: "two", period: "month", source: "all", budgetUsd: 25 },
    ]), /same source, period, and budget/);

    assert.deepStrictEqual(validateCostAlertRules([
      { id: "legacy", period: "day", budgetUsd: 10 },
    ]), [{ id: "legacy", period: "day", source: "all", budgetUsd: 10 }]);
    assert.doesNotThrow(() => validateCostAlertRules([
      { id: "codex", period: "day", source: "codex", budgetUsd: 10 },
      { id: "claude", period: "day", source: "claude", budgetUsd: 10 },
    ]));
  });

  test("uses local calendar day, Monday week, and calendar month boundaries", () => {
    const wednesday = new Date(2026, 6, 15, 14, 30);
    assert.strictEqual(localDay(periodStart("day", wednesday)), "2026-07-15");
    assert.strictEqual(localDay(periodStart("week", wednesday)), "2026-07-13");
    assert.strictEqual(localDay(periodStart("month", wednesday)), "2026-07-01");
    assert.strictEqual(periodKey("day", wednesday), "2026-07-15");
    assert.strictEqual(periodKey("week", wednesday), "2026-07-13");
    assert.strictEqual(periodKey("month", wednesday), "2026-07");

    const earliest = earliestPeriodStart([
      { id: "day", period: "day", source: "all", budgetUsd: 1 },
      { id: "month", period: "month", source: "all", budgetUsd: 1 },
    ], wednesday);
    assert.strictEqual(localDay(earliest), "2026-07-01");
  });

  test("emits 80, 95, and 100 percent alerts at exact boundaries", () => {
    const now = new Date(2026, 6, 15, 12);
    const rule: CostAlertRule = { id: "daily", period: "day", source: "all", budgetUsd: 10 };
    let acknowledgements: CostAlertAcknowledgement[] = [];

    let alerts = pendingCostAlerts([rule], [dailyRow(now, 8)], acknowledgements, now);
    assert.strictEqual(alerts[0].level, 80);
    acknowledgements = acknowledgeThrough(acknowledgements, alerts[0]);

    alerts = pendingCostAlerts([rule], [dailyRow(now, 9.5)], acknowledgements, now);
    assert.strictEqual(alerts[0].level, 95);
    acknowledgements = acknowledgeThrough(acknowledgements, alerts[0]);

    alerts = pendingCostAlerts([rule], [dailyRow(now, 10, 2)], acknowledgements, now);
    assert.strictEqual(alerts[0].level, 100);
    assert.strictEqual(alerts[0].unknownCostTurns, 2);
  });

  test("a jump shows only the highest level and confirming it acknowledges lower levels", () => {
    const now = new Date(2026, 6, 15, 12);
    const rule: CostAlertRule = { id: "daily", period: "day", source: "all", budgetUsd: 10 };
    const alert = pendingCostAlerts([rule], [dailyRow(now, 12)], [], now)[0];
    assert.strictEqual(alert.level, 100);
    assert.deepStrictEqual(
      acknowledgeThrough([], alert).map((item) => item.level),
      [...COST_ALERT_LEVELS],
    );
  });

  test("applies each alert only to its selected source", () => {
    const now = new Date(2026, 6, 15, 12);
    const alerts = pendingCostAlerts([
      { id: "all", period: "day", source: "all", budgetUsd: 10 },
      { id: "codex", period: "day", source: "codex", budgetUsd: 5 },
      { id: "claude", period: "day", source: "claude", budgetUsd: 10 },
    ], [
      dailyRow(now, 6, 0, "codex"),
      dailyRow(now, 4, 0, "claude"),
    ], [], now);

    assert.deepStrictEqual(alerts.map((alert) => [alert.rule.id, alert.level, alert.costUsd]), [
      ["all", 100, 10],
      ["codex", 100, 6],
    ]);
  });

  test("prunes deleted rules, duplicate acknowledgements, and previous periods", () => {
    const now = new Date(2026, 6, 15, 12);
    const rule: CostAlertRule = { id: "daily", period: "day", source: "all", budgetUsd: 10 };
    const current = { ruleId: "daily", periodKey: "2026-07-15", level: 80 as const };
    assert.deepStrictEqual(pruneAcknowledgements([rule], [
      current,
      current,
      { ruleId: "daily", periodKey: "2026-07-14", level: 95 },
      { ruleId: "deleted", periodKey: "2026-07-15", level: 100 },
    ], now), [current]);
  });

  test("controller does not query when no rules are configured", async () => {
    const coordinator = new FakeCoordinator([]);
    const controller = new CostAlertController(coordinator, new MemoryMemento() as unknown as vscode.Memento);
    await controller.evaluateNow();
    assert.strictEqual(coordinator.queryCount, 0);
    controller.dispose();
  });

  test("the Codex guard is updated while a notification is still unanswered", async () => {
    const now = new Date();
    const published: CodexSpendBlock[][] = [];
    let notified = 0;
    const controller = new CostAlertController(
      new FakeCoordinator([dailyRow(now, 12)]),
      seededState([
        { id: "block", period: "day", source: "codex", budgetUsd: 10, blockCodex: true },
        { id: "warn", period: "day", source: "codex", budgetUsd: 11 },
      ]) as unknown as vscode.Memento,
      () => { notified++; return new Promise<string | undefined>(() => undefined); },
      undefined,
      (blocks) => { published.push(blocks); },
    );
    void controller.evaluateNow();
    await waitFor(() => notified > 0);
    await controller.refreshCodexGuard();
    assert.deepStrictEqual(published.at(-1)?.map((block) => block.ruleId), ["block"]);
    controller.dispose();
  });

  test("saving rules refreshes the Codex guard, clearing it when nothing blocks", async () => {
    const now = new Date();
    const published: CodexSpendBlock[][] = [];
    const controller = new CostAlertController(
      new FakeCoordinator([dailyRow(now, 12)]),
      new MemoryMemento() as unknown as vscode.Memento,
      async () => undefined,
      undefined,
      (blocks) => { published.push(blocks); },
    );
    await controller.saveRules([{ id: "block", period: "day", source: "codex", budgetUsd: 10, blockCodex: true }]);
    await waitFor(() => published.length > 0);
    assert.deepStrictEqual(published.at(-1)?.map((block) => block.ruleId), ["block"]);

    await controller.saveRules([{ id: "block", period: "day", source: "codex", budgetUsd: 10 }]);
    await waitFor(() => published.at(-1)?.length === 0);
    controller.dispose();
  });

  test("another window's guard refresh follows rules saved in this window", async () => {
    const now = new Date();
    const shared = seededState([{ id: "block", period: "day", source: "codex", budgetUsd: 10, blockCodex: true }]);
    const publishedByOther: CodexSpendBlock[][] = [];
    const thisWindow = new CostAlertController(new FakeCoordinator([dailyRow(now, 12)]), shared as unknown as vscode.Memento, async () => undefined);
    const otherWindow = new CostAlertController(
      new FakeCoordinator([dailyRow(now, 12)]),
      shared as unknown as vscode.Memento,
      async () => undefined,
      undefined,
      (blocks) => { publishedByOther.push(blocks); },
    );

    await thisWindow.saveRules([{ id: "block", period: "day", source: "codex", budgetUsd: 10 }]);
    await otherWindow.refreshCodexGuard();
    assert.strictEqual(publishedByOther.length, 1);
    assert.strictEqual(publishedByOther[0].length, 0, "a lifted block must not come back from a stale window");

    await thisWindow.saveRules([{ id: "block", period: "day", source: "codex", budgetUsd: 10, blockCodex: true }]);
    await otherWindow.refreshCodexGuard();
    assert.deepStrictEqual(publishedByOther.at(-1)?.map((block) => block.ruleId), ["block"]);
    thisWindow.dispose();
    otherWindow.dispose();
  });

  test("saving announces the saved rules, so the guard can be installed", async () => {
    const controller = new CostAlertController(new FakeCoordinator([]), new MemoryMemento() as unknown as vscode.Memento);
    const saved: CostAlertRule[][] = [];
    controller.onDidSaveRules((rules) => saved.push(rules));
    await controller.saveRules([{ id: "block", period: "day", source: "codex", budgetUsd: 10, blockCodex: true }]);
    assert.deepStrictEqual(saved, [[{ id: "block", period: "day", source: "codex", budgetUsd: 10, blockCodex: true }]]);
    await assert.rejects(controller.saveRules([{ id: "bad", period: "day", source: "all", budgetUsd: 10, blockCodex: true }]));
    assert.strictEqual(saved.length, 1, "a rejected save announces nothing");
    controller.dispose();
  });

  test("a failing guard publisher does not stop the alerts", async () => {
    const now = new Date();
    let notified = 0;
    const controller = new CostAlertController(
      new FakeCoordinator([dailyRow(now, 12)]),
      seededState([{ id: "block", period: "day", source: "codex", budgetUsd: 10, blockCodex: true }]) as unknown as vscode.Memento,
      async () => { notified++; return undefined; },
      undefined,
      () => { throw new Error("disk full"); },
    );
    const originalError = console.error;
    console.error = () => undefined;
    try {
      await controller.refreshCodexGuard();
      await controller.evaluateNow();
    } finally {
      console.error = originalError;
    }
    assert.strictEqual(notified, 1);
    controller.dispose();
  });

  test("Confirm persists the reached level while dismiss leaves it unacknowledged", async () => {
    const now = new Date();
    const rule: CostAlertRule = { id: "daily", period: "day", source: "all", budgetUsd: 10 };

    const confirmedState = seededState([rule]);
    const confirmedMessages: string[] = [];
    const confirmed = new CostAlertController(
      new FakeCoordinator([dailyRow(now, 9.5)]),
      confirmedState as unknown as vscode.Memento,
      async (message) => { confirmedMessages.push(message); return "Confirm"; },
    );
    await confirmed.evaluateNow();
    const stored = confirmedState.get<{ acknowledgements: CostAlertAcknowledgement[] }>(COST_ALERT_ACKS_STORAGE_KEY);
    assert.deepStrictEqual(stored?.acknowledgements.map((item) => item.level), [80, 95]);
    assert.ok(confirmedMessages[0].includes("reached 95%"));
    confirmed.dispose();

    let reloadedNotifications = 0;
    const reloaded = new CostAlertController(
      new FakeCoordinator([dailyRow(now, 9.5)]),
      confirmedState as unknown as vscode.Memento,
      async () => { reloadedNotifications++; return undefined; },
    );
    await reloaded.evaluateNow();
    assert.strictEqual(reloadedNotifications, 0, "confirmed levels should stay silent after reload");
    reloaded.dispose();

    const dismissedState = seededState([rule]);
    const dismissed = new CostAlertController(
      new FakeCoordinator([dailyRow(now, 8)]),
      dismissedState as unknown as vscode.Memento,
      async () => undefined,
    );
    await dismissed.evaluateNow();
    assert.strictEqual(dismissedState.get(COST_ALERT_ACKS_STORAGE_KEY), undefined);
    dismissed.dispose();
  });

  test("editing a rule source clears its acknowledgements", async () => {
    const now = new Date();
    const state = seededState(
      [{ id: "daily", period: "day", source: "all", budgetUsd: 10 }],
      [{ ruleId: "daily", periodKey: periodKey("day", now), level: 80 }],
    );
    const controller = new CostAlertController(new FakeCoordinator([]), state as unknown as vscode.Memento);
    await controller.saveRules([{ id: "daily", period: "day", source: "claude", budgetUsd: 10 }]);
    const stored = state.get<{ acknowledgements: CostAlertAcknowledgement[] }>(COST_ALERT_ACKS_STORAGE_KEY);
    assert.deepStrictEqual(stored?.acknowledgements, []);
    controller.dispose();
  });

  test("changing source cancels a pending notification for the old source", async () => {
    const now = new Date();
    let releaseQuery: ((result: AnalyticsResult) => void) | undefined;
    const coordinator = new FakeCoordinator([], () => {
      if (coordinator.queryCount === 1) {
        return new Promise<AnalyticsResult>((resolve) => { releaseQuery = resolve; });
      }
      return Promise.resolve({ view: "series", series: [] });
    });
    let notifications = 0;
    const controller = new CostAlertController(
      coordinator,
      seededState([{ id: "daily", period: "day", source: "codex", budgetUsd: 10 }]) as unknown as vscode.Memento,
      async () => { notifications++; return undefined; },
    );

    const evaluation = controller.evaluateNow();
    assert.ok(releaseQuery);
    await controller.saveRules([{ id: "daily", period: "day", source: "claude", budgetUsd: 10 }]);
    await evaluation;
    releaseQuery({ view: "series", series: [dailyRow(now, 10, 0, "codex")] });
    await new Promise((resolve) => setImmediate(resolve));

    assert.strictEqual(notifications, 0);
    controller.dispose();
  });

  test("saving starts the new alert evaluation without waiting for an old notification", async () => {
    const now = new Date();
    let oldNotificationShown = false;
    let releaseOldNotification: ((action: string | undefined) => void) | undefined;
    const messages: string[] = [];
    const controller = new CostAlertController(
      new FakeCoordinator([dailyRow(now, 8)]),
      seededState([{ id: "old-alert", period: "day", source: "all", budgetUsd: 10 }]) as unknown as vscode.Memento,
      (message) => {
        messages.push(message);
        if (!oldNotificationShown) {
          oldNotificationShown = true;
          return new Promise((resolve) => { releaseOldNotification = resolve; });
        }
        return Promise.resolve(undefined);
      },
    );

    const oldEvaluation = controller.evaluateNow();
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(releaseOldNotification);

    await controller.saveRules([{ id: "new-alert", period: "day", source: "all", budgetUsd: 10 }]);
    await oldEvaluation;
    await new Promise((resolve) => setImmediate(resolve));

    assert.strictEqual(messages.length, 2);
    assert.ok(messages[1].startsWith("Token Watch: All · Daily cost reached 80%"));
    releaseOldNotification(undefined);
    controller.dispose();
  });

  test("deleting and recreating the same alert notifies again", async () => {
    const now = new Date();
    const oldRule: CostAlertRule = { id: "old-alert", period: "day", source: "all", budgetUsd: 10 };
    const state = seededState(
      [oldRule],
      [{ ruleId: oldRule.id, periodKey: periodKey("day", now), level: 80 }],
    );
    const messages: string[] = [];
    const controller = new CostAlertController(
      new FakeCoordinator([dailyRow(now, 8)]),
      state as unknown as vscode.Memento,
      async (message) => { messages.push(message); return undefined; },
    );

    await controller.saveRules([]);
    await new Promise((resolve) => setImmediate(resolve));
    await controller.saveRules([{ id: "new-alert", period: "day", source: "all", budgetUsd: 10 }]);
    await new Promise((resolve) => setImmediate(resolve));

    assert.strictEqual(messages.length, 1);
    assert.ok(messages[0].startsWith("Token Watch: All · Daily cost reached 80%"));
    const stored = state.get<{ acknowledgements: CostAlertAcknowledgement[] }>(COST_ALERT_ACKS_STORAGE_KEY);
    assert.deepStrictEqual(stored?.acknowledgements, []);
    controller.dispose();
  });

  test("uses the selected language for native notifications and confirmation", async () => {
    const now = new Date();
    let notification = "";
    let actionLabel = "";
    const controller = new CostAlertController(
      new FakeCoordinator([dailyRow(now, 8)]),
      seededState([{ id: "daily", period: "day", source: "codex", budgetUsd: 10 }]) as unknown as vscode.Memento,
      async (message, action) => {
        notification = message;
        actionLabel = action;
        return undefined;
      },
      () => "vi",
    );

    await controller.evaluateNow();
    assert.ok(notification.includes("Codex · Chi phí Hàng ngày đã đạt 80%"));
    assert.strictEqual(actionLabel, "Xác nhận");
    controller.dispose();
  });

  test("coalesces overlapping evaluations into one active and one trailing query", async () => {
    const now = new Date();
    let releaseFirst: ((result: AnalyticsResult) => void) | undefined;
    const coordinator = new FakeCoordinator([dailyRow(now, 0)], () => {
      if (coordinator.queryCount === 1) {
        return new Promise<AnalyticsResult>((resolve) => { releaseFirst = resolve; });
      }
      return Promise.resolve({ view: "series", series: [] });
    });
    const controller = new CostAlertController(
      coordinator,
      seededState([{ id: "daily", period: "day", source: "all", budgetUsd: 10 }]) as unknown as vscode.Memento,
    );

    const first = controller.evaluateNow();
    void controller.evaluateNow();
    void controller.evaluateNow();
    assert.strictEqual(coordinator.queryCount, 1);
    assert.ok(releaseFirst);
    releaseFirst({ view: "series", series: [] });
    await first;
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(coordinator.queryCount, 2);
    controller.dispose();
  });
});

class MemoryMemento {
  private readonly values = new Map<string, unknown>();

  get<T>(key: string, defaultValue?: T): T | undefined {
    return (this.values.has(key) ? this.values.get(key) : defaultValue) as T | undefined;
  }

  update(key: string, value: unknown): Thenable<void> {
    if (value === undefined) {
      this.values.delete(key);
    } else {
      this.values.set(key, value);
    }
    return Promise.resolve();
  }

  keys(): readonly string[] {
    return Array.from(this.values.keys());
  }
}

class FakeCoordinator implements CostAlertCoordinator {
  readonly scanComplete = new vscode.EventEmitter<never>();
  readonly onScanComplete = this.scanComplete.event;
  queryCount = 0;

  constructor(
    private readonly series: DailyAggregate[],
    private readonly queryImplementation?: (query: AnalyticsQuery) => Promise<AnalyticsResult>,
  ) {}

  query(query: AnalyticsQuery): Promise<AnalyticsResult> {
    this.queryCount++;
    return this.queryImplementation?.(query) ?? Promise.resolve({ view: "series", series: this.series });
  }
}

function seededState(rules: CostAlertRule[], acknowledgements?: CostAlertAcknowledgement[]): MemoryMemento {
  const state = new MemoryMemento();
  void state.update(COST_ALERT_RULES_STORAGE_KEY, { version: 1, rules });
  if (acknowledgements) {
    void state.update(COST_ALERT_ACKS_STORAGE_KEY, { version: 1, acknowledgements });
  }
  return state;
}

function dailyRow(now: Date, costUsd: number, unknownCostTurns = 0, source: "codex" | "claude" = "codex"): DailyAggregate {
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
    unknownCostTurns,
  };
}

async function waitFor(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) { throw new Error("condition not met in time"); }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
