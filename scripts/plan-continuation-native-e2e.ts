import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";

function planConsiderDecision(input: NativeRecord<"PlanConsiderDecisionInput">) {
  const native = planContinuationOps.planConsiderAllNative({ ...input });
  if (native === undefined || typeof native.outcome !== "string") return undefined;
  return JSON.parse(JSON.stringify(native));
}

import { operations as planContinuationOps } from "../src/backend/agent/plan-continuation-native";
import type { NativeRecord } from "../src/backend/native-protocol";

function planClaimDecision(input: NativeRecord<"PlanClaimDecisionInput">): string | undefined {
  return planContinuationOps.planClaimAllNative({ ...input });
}
function planAfterFailureDecision(input: NativeRecord<"PlanAfterFailureDecisionInput">): boolean | undefined {
  return planContinuationOps.planAfterFailureAllNative({ ...input });
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "plan-continuation-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
  readonly expected: unknown;
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const considerPlan = {
  chained: false,
  previousKind: null,
  count: 0,
  limit: 3,
  openCount: 1,
  answerLength: 4,
  worked: false,
  progressed: false,
  idleTurns: 0,
  mayRepeat: true,
  mode: "no",
  stoppedBefore: false,
  nextStepNotFalse: true,
};
const considerStopped = { ...considerPlan, chained: true, previousKind: "plan", count: 3 };
const considerCheck = { ...considerPlan, openCount: 0, mode: "allowFinal" };

function mapConsider(value: DynamicRecord | undefined): DynamicRecord | undefined {
  if (value === undefined) return undefined;
  return {
    outcome: value.outcome,
    ...(typeof value.kind === "string" ? { kind: value.kind } : {}),
    ...(typeof value.keepMode === "string" ? { keepMode: value.keepMode } : {}),
    ...(typeof value.keepShownKind === "string" ? { keepShownKind: value.keepShownKind } : {}),
  };
}

const cases: Case[] = [
  {
    name: "consider-plan",
    run: () => mapConsider(planConsiderDecision(considerPlan)),
    native: () => mapConsider(planContinuationOps.planConsiderAllNative({ ...considerPlan })),
    expected: { outcome: "kind", kind: "plan" },
  },
  {
    name: "consider-stopped",
    run: () => mapConsider(planConsiderDecision(considerStopped)),
    native: () => mapConsider(planContinuationOps.planConsiderAllNative({ ...considerStopped })),
    expected: { outcome: "stopped" },
  },
  {
    name: "consider-check",
    run: () => mapConsider(planConsiderDecision(considerCheck)),
    native: () => mapConsider(planContinuationOps.planConsiderAllNative({ ...considerCheck })),
    expected: { outcome: "check", keepMode: "checkFinal", keepShownKind: "idle" },
  },
  {
    name: "after-failure-proceed",
    run: () => planAfterFailureDecision({ count: 0, limit: 2, chained: false, previousFailureContinued: false }),
    native: () =>
      planContinuationOps.planAfterFailureAllNative({
        count: 0,
        limit: 2,
        chained: false,
        previousFailureContinued: false,
      }),
    expected: true,
  },
  {
    name: "after-failure-stop",
    run: () => planAfterFailureDecision({ count: 2, limit: 2, chained: true, previousFailureContinued: false }),
    native: () =>
      planContinuationOps.planAfterFailureAllNative({
        count: 2,
        limit: 2,
        chained: true,
        previousFailureContinued: false,
      }),
    expected: false,
  },
  {
    name: "claim-compaction",
    run: () =>
      planClaimDecision({
        chainPresent: true,
        deliveryIncluded: true,
        othersQueued: false,
        chainKind: "compaction",
        gapPresent: false,
        hasPlan: false,
      }),
    native: () =>
      planContinuationOps.planClaimAllNative({
        chainPresent: true,
        deliveryIncluded: true,
        othersQueued: false,
        chainKind: "compaction",
        gapPresent: false,
        hasPlan: false,
      }),
    expected: "compaction",
  },
  {
    name: "claim-none-queued",
    run: () =>
      planClaimDecision({
        chainPresent: true,
        deliveryIncluded: true,
        othersQueued: true,
        chainKind: "plan",
        gapPresent: false,
        hasPlan: true,
      }),
    native: () =>
      planContinuationOps.planClaimAllNative({
        chainPresent: true,
        deliveryIncluded: true,
        othersQueued: true,
        chainKind: "plan",
        gapPresent: false,
        hasPlan: true,
      }),
    expected: "none",
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const native = entry.native();
  const wired = entry.run();
  const pass = matches(wired, entry.expected) && matches(native, entry.expected);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
}
const failed = results.filter((entry) => !entry.pass);
const report = {
  total: results.length,
  failed: failed.length,
  nativeUsed: results.filter((entry) => entry.nativeUsed).length,
  cases: results,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(
  `${JSON.stringify({ total: report.total, failed: report.failed, nativeUsed: report.nativeUsed }, null, 2)}\n`,
);
if (report.failed > 0) {
  throw new Error(`${report.failed} plan-continuation-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
