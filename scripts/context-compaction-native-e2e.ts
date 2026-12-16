import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  autoCompactShareNative,
  compactionWindowForNative,
  operations as contextCompactionOps,
  unknownBudgetNative,
  updateCompactionBudget,
} from "../src/backend/agent/context-compaction-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/context-compaction-native-e2e");

function libraryFile(): "openbot_native.dll" | "libopenbot_native.dylib" | "libopenbot_native.so" {
  if (process.platform === "win32") return "openbot_native.dll";
  if (process.platform === "darwin") return "libopenbot_native.dylib";
  return "libopenbot_native.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function check(name: string, run: () => void): void {
  let pass = true;
  try {
    run();
  } catch {
    pass = false;
  }
  results.push({ name, pass });
}

function activeBudget() {
  const initial = unknownBudgetNative();
  assert.ok(initial);
  const budget: Parameters<typeof updateCompactionBudget>[0] = { ...initial };
  const advance = (change: Parameters<typeof updateCompactionBudget>[1]) => updateCompactionBudget(budget, change, 0.8);
  const usage = (usedTokens: number, awaitingPost = false) =>
    advance({ kind: "usage", usedTokens, contextWindow: 100000, size: null, awaitingPost });
  usage(90000);
  return { advance, usage, budget };
}

function directChecks(): void {
  check("only one turn can claim a reservation and release permits a new turn", () => {
    const { advance, budget } = activeBudget();
    const turnId = "sesión-東京-🚀";
    assert.equal(advance({ kind: "claim", turnId }).allowed, false);
    assert.equal(advance({ kind: "reserve", manual: false }).allowed, true);
    assert.equal(advance({ kind: "claim", turnId }).allowed, true);
    assert.equal(advance({ kind: "claim", turnId: "second" }).allowed, false);
    assert.equal(budget.compactionTurnId, turnId);
    assert.equal(advance({ kind: "finish", completed: false }).notify, true);
    advance({ kind: "failure" });
    advance({ kind: "release" });
    assert.equal(budget.phase, "idle");
    assert.equal(budget.compactionTurnId, null);
    assert.equal(budget.lastCompactedTokens, 90000);
    assert.equal(budget.failedCompactions, 1);
    assert.equal(advance({ kind: "reserve", manual: true }).allowed, true);
    assert.equal(advance({ kind: "claim", turnId: "second" }).allowed, true);
    advance({ kind: "markCompacted" });
    advance({ kind: "finish", completed: true });
    advance({ kind: "release" });
    assert.equal(budget.awaitingUsage, true);
    assert.equal(budget.failedCompactions, 0);
    assert.equal(advance({ kind: "retry" }).allowed, false);
  });
  check("a timeout interrupts a running turn once and suppresses the second failure notice", () => {
    const { advance, budget } = activeBudget();
    advance({ kind: "reserve", manual: false });
    advance({ kind: "failure" });
    assert.equal(advance({ kind: "timeout" }).allowed, false);
    advance({ kind: "release" });
    advance({ kind: "reserve", manual: true });
    advance({ kind: "claim", turnId: "active" });
    assert.equal(advance({ kind: "failure" }).notify, true);
    assert.equal(advance({ kind: "timeout" }).allowed, true);
    assert.equal(advance({ kind: "timeout" }).allowed, false);
    assert.equal(budget.phase, "stopping");
    assert.equal(advance({ kind: "finish", completed: false }).notify, false);
    advance({ kind: "release" });
    assert.equal(budget.failedCompactions, 2);
    assert.equal(budget.compactionTurnId, null);
  });
  check("a failed load needs fresh growth before automatic compaction", () => {
    const { advance, usage, budget } = activeBudget();
    advance({ kind: "reserve", manual: false });
    advance({ kind: "rememberUsage" });
    advance({ kind: "release" });
    usage(94999);
    assert.equal(budget.pending, false);
    usage(95000);
    assert.equal(budget.pending, true);
  });
  check("a handoff keeps the prior count and waits for the new session's usage", () => {
    const { advance, usage, budget } = activeBudget();
    usage(91000, true);
    advance({ kind: "reserve", manual: true });
    advance({ kind: "claim", turnId: "previous" });
    advance({ kind: "failure" });
    advance({ kind: "handoff", compactedTokens: 90000 });
    assert.deepEqual(budget, {
      ...unknownBudgetNative(),
      lastCompactedTokens: 90000,
      ineffectiveCompactions: 1,
      awaitingUsage: true,
    });
    assert.equal(usage(85000).notify, true);
    assert.equal(budget.pending, false);
  });
  check("automatic stop, manual reserve, and fresh usage", () => {
    const budget = unknownBudgetNative();
    assert.ok(budget);
    const usage = (usedTokens: number, awaitingPost: boolean) =>
      updateCompactionBudget(
        budget,
        { kind: "usage", usedTokens, contextWindow: 100000, size: null, awaitingPost },
        0.8,
      );
    assert.equal(usage(90000, true).notify, false);
    assert.equal(usage(96000, true).notify, true);
    assert.equal(budget.pending, false);
    assert.equal(updateCompactionBudget(budget, { kind: "retry" }, 0.8).allowed, false);
    assert.equal(updateCompactionBudget(budget, { kind: "reserve", manual: false }, 0.8).allowed, false);
    assert.equal(updateCompactionBudget(budget, { kind: "reserve", manual: true }, 0.8).allowed, true);
    assert.equal(updateCompactionBudget(budget, { kind: "reserve", manual: true }, 0.8).allowed, false);
    usage(10000, false);
    assert.equal(budget.ineffectiveCompactions, 0);
  });
  check("only consecutive compactions with insufficient growth trigger a loop", () => {
    const budget = unknownBudgetNative();
    assert.ok(budget);
    const usage = (usedTokens: number, awaitingPost: boolean) =>
      updateCompactionBudget(
        budget,
        { kind: "usage", usedTokens, contextWindow: 100000, size: null, awaitingPost },
        0.8,
      );
    const repeat = () => updateCompactionBudget(budget, { kind: "repeat" }, 0.8).allowed;
    usage(50000, false);
    assert.equal(repeat(), false);
    usage(50000, true);
    assert.equal(repeat(), false);
    usage(50000, true);
    usage(55000, false);
    assert.equal(repeat(), false);
    assert.equal(budget.repeatedCompactions, 0);
    usage(55000, true);
    assert.equal(repeat(), false);
    usage(55000, true);
    assert.equal(repeat(), true);
    assert.equal(repeat(), false);
  });
  check("growth-and-window", () => {
    assert.strictEqual(contextCompactionOps.minimumGrowthNative(100000), 5000);
    assert.strictEqual(contextCompactionOps.minimumGrowthNative(1000), 1024);
    assert.strictEqual(compactionWindowForNative({ contextWindow: 100000, size: null, threshold: 0.8 }), 100000);
    assert.strictEqual(compactionWindowForNative({ contextWindow: 100000, size: 40000, threshold: 0.8 }), 50000);
    assert.strictEqual(autoCompactShareNative({ size: 40000, contextWindow: 100000, threshold: 0.8 }), 0.4);
    assert.strictEqual(autoCompactShareNative({ size: null, contextWindow: 100000, threshold: 0.8 }), 0.8);
  });
  check("stopped-and-modes", () => {
    assert.strictEqual(
      contextCompactionOps.stoppedKindNative({ ineffective: 2, failed: 0, ineffectiveLimit: 2, failedLimit: 2 }),
      true,
    );
    assert.strictEqual(
      contextCompactionOps.stoppedKindNative({ ineffective: 1, failed: 1, ineffectiveLimit: 2, failedLimit: 2 }),
      false,
    );
    assert.deepStrictEqual(unknownBudgetNative(), {
      usedTokens: 0,
      contextWindow: 1,
      compactionWindow: 1,
      pending: false,
      phase: "idle",
      compactionTurnId: null,
      lastCompactedTokens: null,
      ineffectiveCompactions: 0,
      failedCompactions: 0,
      awaitingUsage: false,
      compactionResultTokens: null,
      repeatedCompactions: 0,
    });
    assert.strictEqual(contextCompactionOps.compactsOnRequestModeNative("handoff"), true);
    assert.strictEqual(contextCompactionOps.compactsOnRequestModeNative("native"), false);
    assert.strictEqual(contextCompactionOps.compactsInSessionNative("native", true), true);
    assert.strictEqual(
      contextCompactionOps.compactsWhenAskedNative({ mode: "none", compactsOnDemand: true, hasReason: true }),
      true,
    );
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_NATIVE_REQUEST_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `context compaction library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_CONTEXT_COMPACTION_DISABLED = "1";
  const disabledUndefined =
    contextCompactionOps.minimumGrowthNative(1000) === undefined &&
    compactionWindowForNative({ contextWindow: 1, size: null, threshold: 0.8 }) === undefined &&
    contextCompactionOps.stoppedKindNative({ ineffective: 0, failed: 0, ineffectiveLimit: 2, failedLimit: 2 }) ===
      undefined &&
    unknownBudgetNative() === undefined &&
    contextCompactionOps.compactsOnRequestModeNative("events") === undefined;
  delete process.env.OPENBOT_CONTEXT_COMPACTION_DISABLED;
  results.push({ name: "direct-disabled-undefined", pass: disabledUndefined });

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
