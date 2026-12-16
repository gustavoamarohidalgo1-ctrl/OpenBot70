import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  backupWaitEndNative,
  failureDelayNative,
  failureWindowNative,
  futureResetNative,
  limitDelayNative,
  limitKeyNative,
  refusedHoldNative,
  resetElapsedNative,
  returnDelayNative,
  spentWindowResetNative,
} from "../src/backend/agent/usage-limit-gate-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "usage-limit-gate-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];

function record(name: string, nativeUsed: boolean, actual: unknown, expected: unknown): void {
  results.push({
    name,
    pass: JSON.stringify(actual) === JSON.stringify(expected),
    nativeUsed,
  });
}

function recordRefused(
  name: string,
  nowMs: number,
  last: { readonly count: number; readonly endsAt: number } | null,
  held: boolean,
  expected: { readonly count: number; readonly endsAt: number; readonly hold: number },
): void {
  const actual = refusedHoldNative(nowMs, last, held);
  record(name, actual !== undefined, actual, expected);
}

function recordFailureWindow(
  name: string,
  input: {
    readonly nowMs: number;
    readonly previousEndsAt: number | null;
    readonly previousInfinite: boolean;
    readonly resetDelayMs: number | null;
    readonly refusedHoldMs: number | null;
    readonly notOffered: boolean;
    readonly unlicensed: boolean;
  },
  expected: { readonly infinite: boolean; readonly endsAt: number | null },
): void {
  const actual = failureWindowNative(input);
  record(name, actual !== undefined, actual, expected);
}

const spentWindowReset = spentWindowResetNative({
  windows: [
    { usedPercent: 100, resetsAt: 5000 },
    { usedPercent: 50, resetsAt: 9000 },
    { usedPercent: 100, resetsAt: null },
  ],
  nowSeconds: 1000,
});
record("spent-window-reset", spentWindowReset !== undefined, spentWindowReset, 5000);
const spentWindowResetNone = spentWindowResetNative({
  windows: [{ usedPercent: 100, resetsAt: 900 }],
  nowSeconds: 1000,
});
record("spent-window-reset-none", spentWindowResetNone !== undefined, spentWindowResetNone, null);

const keyNull = limitKeyNative("codex", null, "gpt-6-luna");
record("limit-key-null-account", keyNull !== undefined, keyNull, "codex\u0000\u0000gpt-6-luna");
const keyAccount = limitKeyNative("claude", "acc-1", "claude-opus-4-8");
record("limit-key-account", keyAccount !== undefined, keyAccount, "claude\u0000acc-1\u0000claude-opus-4-8");

const future = futureResetNative(5000, 1_000_000);
record("future-reset-active", future !== undefined, future, 5000);
const futurePast = futureResetNative(999, 1_000_000);
record("future-reset-past", futurePast !== undefined, futurePast, null);
const futureBoundary = futureResetNative(1000, 1_000_000);
record("future-reset-boundary", futureBoundary !== undefined, futureBoundary, null);
const futureNull = futureResetNative(null, 1_000_000);
record("future-reset-null", futureNull !== undefined, futureNull, null);

const elapsedExact = resetElapsedNative(1000, 1_030_000);
record("reset-elapsed-exact", elapsedExact !== undefined, elapsedExact, true);
const elapsedBefore = resetElapsedNative(1000, 1_029_999);
record("reset-elapsed-before", elapsedBefore !== undefined, elapsedBefore, false);
const elapsedNull = resetElapsedNative(null, 5_000_000);
record("reset-elapsed-null", elapsedNull !== undefined, elapsedNull, false);

recordRefused("refused-hold-first", 1_000_000, null, false, {
  count: 1,
  endsAt: 1_600_000,
  hold: 600_000,
});
recordRefused("refused-hold-held", 1_100_000, { count: 1, endsAt: 1_600_000 }, true, {
  count: 1,
  endsAt: 1_700_000,
  hold: 600_000,
});
recordRefused("refused-hold-grow", 1_100_000, { count: 1, endsAt: 1_600_000 }, false, {
  count: 2,
  endsAt: 2_300_000,
  hold: 1_200_000,
});
recordRefused("refused-hold-cap", 1_100_000, { count: 10, endsAt: 1_100_000 }, true, {
  count: 10,
  endsAt: 4_700_000,
  hold: 3_600_000,
});
recordRefused("refused-hold-reset", 1_100_000, { count: 5, endsAt: -2_600_000 }, true, {
  count: 1,
  endsAt: 1_700_000,
  hold: 600_000,
});

recordFailureWindow(
  "failure-window-default",
  {
    nowMs: 1000,
    previousEndsAt: null,
    previousInfinite: false,
    resetDelayMs: null,
    refusedHoldMs: null,
    notOffered: false,
    unlicensed: false,
  },
  { infinite: false, endsAt: 601_000 },
);
recordFailureWindow(
  "failure-window-reset-delay-large",
  {
    nowMs: 1000,
    previousEndsAt: null,
    previousInfinite: false,
    resetDelayMs: 600_000,
    refusedHoldMs: null,
    notOffered: false,
    unlicensed: false,
  },
  { infinite: false, endsAt: 631_000 },
);
recordFailureWindow(
  "failure-window-refused",
  {
    nowMs: 1000,
    previousEndsAt: null,
    previousInfinite: false,
    resetDelayMs: null,
    refusedHoldMs: 1_200_000,
    notOffered: false,
    unlicensed: false,
  },
  { infinite: false, endsAt: 1_201_000 },
);
recordFailureWindow(
  "failure-window-previous-larger",
  {
    nowMs: 1000,
    previousEndsAt: 2_000_000,
    previousInfinite: false,
    resetDelayMs: null,
    refusedHoldMs: null,
    notOffered: false,
    unlicensed: false,
  },
  { infinite: false, endsAt: 2_000_000 },
);
recordFailureWindow(
  "failure-window-previous-smaller",
  {
    nowMs: 1000,
    previousEndsAt: 100,
    previousInfinite: false,
    resetDelayMs: null,
    refusedHoldMs: null,
    notOffered: false,
    unlicensed: false,
  },
  { infinite: false, endsAt: 601_000 },
);
recordFailureWindow(
  "failure-window-previous-infinite",
  {
    nowMs: 1000,
    previousEndsAt: null,
    previousInfinite: true,
    resetDelayMs: null,
    refusedHoldMs: null,
    notOffered: false,
    unlicensed: false,
  },
  { infinite: true, endsAt: null },
);
recordFailureWindow(
  "failure-window-not-offered",
  {
    nowMs: 1000,
    previousEndsAt: null,
    previousInfinite: false,
    resetDelayMs: null,
    refusedHoldMs: null,
    notOffered: true,
    unlicensed: false,
  },
  { infinite: true, endsAt: null },
);
recordFailureWindow(
  "failure-window-unlicensed",
  {
    nowMs: 1000,
    previousEndsAt: null,
    previousInfinite: false,
    resetDelayMs: null,
    refusedHoldMs: null,
    notOffered: false,
    unlicensed: true,
  },
  { infinite: true, endsAt: null },
);

const failureDelay = failureDelayNative(10_000, 4_000);
record("failure-delay", failureDelay !== undefined, failureDelay, 6_000);
const failureDelayMax = failureDelayNative(4_000 + 3_000_000_000, 4_000);
record("failure-delay-max", failureDelayMax !== undefined, failureDelayMax, 2_147_483_647);
const failureDelayInfinite = failureDelayNative(Number.POSITIVE_INFINITY, 4_000);
record("failure-delay-infinite", failureDelayInfinite !== undefined, failureDelayInfinite, 2_147_483_647);
const failureDelayNegative = failureDelayNative(1_000, 5_000);
record("failure-delay-negative", failureDelayNegative !== undefined, failureDelayNegative, -4_000);

const limitDelayDefault = limitDelayNative(null, false, 1_000_000);
record("limit-delay-default", limitDelayDefault !== undefined, limitDelayDefault, 900_000);
const limitDelayCapped = limitDelayNative(3600, false, 1_000_000);
record("limit-delay-capped", limitDelayCapped !== undefined, limitDelayCapped, 900_000);
const limitDelayBlind = limitDelayNative(3600, true, 1_000_000);
record("limit-delay-blind", limitDelayBlind !== undefined, limitDelayBlind, 2_630_000);
const limitDelayNear = limitDelayNative(1010, false, 1_000_000);
record("limit-delay-near", limitDelayNear !== undefined, limitDelayNear, 40_000);
const limitDelayExpired = limitDelayNative(1, false, 10_000_000);
record("limit-delay-expired", limitDelayExpired !== undefined, limitDelayExpired, 0);
const limitDelayClamp = limitDelayNative(10_000_000, true, 0);
record("limit-delay-clamp", limitDelayClamp !== undefined, limitDelayClamp, 2_147_483_647);

const returnDelay = returnDelayNative(1010, 1_000_000);
record("return-delay", returnDelay !== undefined, returnDelay, 40_000);
const returnDelayCapped = returnDelayNative(5000, 1_000_000);
record("return-delay-capped", returnDelayCapped !== undefined, returnDelayCapped, 900_000);
const returnDelayExpired = returnDelayNative(1, 1_000_000);
record("return-delay-expired", returnDelayExpired !== undefined, returnDelayExpired, 0);

function backup(overrides: {
  readonly found?: boolean;
  readonly reachedPresent?: boolean;
  readonly reachedResetsAt?: number | null;
  readonly failureInfinite?: boolean;
  readonly failureEndsAt?: number | null;
  readonly refusalEndsAt?: number | null;
}): {
  readonly found: boolean;
  readonly reachedPresent: boolean;
  readonly reachedResetsAt: number | null;
  readonly failureInfinite: boolean;
  readonly failureEndsAt: number | null;
  readonly refusalEndsAt: number | null;
} {
  return {
    found: true,
    reachedPresent: false,
    reachedResetsAt: null,
    failureInfinite: false,
    failureEndsAt: null,
    refusalEndsAt: null,
    ...overrides,
  };
}

const waitEmpty = backupWaitEndNative(1_000_000, []);
record("backup-wait-empty", waitEmpty !== undefined, waitEmpty, null);
const waitMissing = backupWaitEndNative(1_000_000, [backup({ found: false })]);
record("backup-wait-missing", waitMissing !== undefined, waitMissing, null);
const waitFailure = backupWaitEndNative(1_000_000, [backup({ failureEndsAt: 1_500_000 })]);
record("backup-wait-failure", waitFailure !== undefined, waitFailure, 1500);
const waitReached = backupWaitEndNative(1_000_000, [backup({ reachedPresent: true, reachedResetsAt: 2000 })]);
record("backup-wait-reached", waitReached !== undefined, waitReached, 1600);
const waitReachedInfinite = backupWaitEndNative(1_000_000, [
  backup({ reachedPresent: true, reachedResetsAt: null, failureEndsAt: 1_500_000 }),
]);
record("backup-wait-reached-infinite", waitReachedInfinite !== undefined, waitReachedInfinite, 1600);
const waitRefusal = backupWaitEndNative(1_000_000, [backup({ failureEndsAt: 1_400_000, refusalEndsAt: 1_200_000 })]);
record("backup-wait-refusal", waitRefusal !== undefined, waitRefusal, 1400);
const waitFailureInfinite = backupWaitEndNative(1_000_000, [backup({ failureInfinite: true })]);
record("backup-wait-failure-infinite", waitFailureInfinite !== undefined, waitFailureInfinite, 1600);
const waitPast = backupWaitEndNative(1_000_000, [backup({ failureEndsAt: 900_000 })]);
record("backup-wait-past", waitPast !== undefined, waitPast, null);
const waitCeil = backupWaitEndNative(1_000_000, [backup({ failureEndsAt: 1_500_001 })]);
record("backup-wait-ceil", waitCeil !== undefined, waitCeil, 1501);
const waitMultiple = backupWaitEndNative(1_000_000, [
  backup({ failureEndsAt: 1_550_000 }),
  backup({ failureEndsAt: 1_500_000 }),
]);
record("backup-wait-multiple", waitMultiple !== undefined, waitMultiple, 1500);
const waitReachedPast = backupWaitEndNative(1_000_000, [
  backup({ reachedPresent: true, reachedResetsAt: 1.5, failureEndsAt: 1_500_000 }),
]);
record("backup-wait-reached-past", waitReachedPast !== undefined, waitReachedPast, 1500);

const failed = results.filter((item) => !item.pass);
const report = {
  ok: failed.length === 0,
  cases: results.length,
  nativeUsed: results.filter((item) => item.nativeUsed).length,
  failed,
};
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
if (failed.length > 0) process.exit(1);
