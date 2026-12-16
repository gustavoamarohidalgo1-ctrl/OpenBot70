import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as contextCompactionOps } from "../src/backend/agent/context-compaction-native";
import { operations as browserHostOps } from "../src/backend/browser-host-native";
import { delegatedStatusNative } from "../src/backend/messaging/messaging-service-native";
import { operations as museDaemonClientOps } from "../src/backend/muse-daemon-client-native";
import { operations as piRpcOps } from "../src/backend/pi-rpc-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-seventysix-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(
  results,
  "expect-input-proceed",
  contextCompactionOps.expectInputDecisionNative({
    budgetFound: true,
    pending: false,
    phaseIdle: true,
    compactionWindow: 1000,
    stoppedFlag: false,
    lastCompactedBlocks: false,
    usedTokens: 900,
    characters: 20000,
    charactersPerToken: 4,
    threshold: 0.8,
  }),
  { code: "proceed", estimated: 5900 },
);
push(
  results,
  "thread-snapshot-include",
  contextCompactionOps.threadSnapshotFilterNative({
    displayEmpty: true,
    entries: [
      { agentFound: true, offersCompaction: true, displayFound: true, handoffUsage: false },
      { agentFound: true, offersCompaction: false, displayFound: true, handoffUsage: false },
    ],
  }),
  { include: [true, false], handoffUsage: [false, false] },
);
push(results, "dispose-timer", contextCompactionOps.disposeTimerNative({ timerPresent: true }), { clearTimer: true });
push(
  results,
  "failure-text-stalled",
  piRpcOps.failureTextBranchNative({
    messagePresent: true,
    providerIsPi: false,
    is401: false,
    is402Afford: false,
    is402: false,
    refusedFound: false,
    contextTooSmall: false,
  }),
  { branch: "redacted" },
);
push(
  results,
  "observe-notification-set-held",
  museDaemonClientOps.observeNotificationFlagsNative({
    isTurnStarted: true,
    turnValid: true,
    heldMatches: true,
    isTurnCompleted: false,
    turnFailed: false,
    isItemCompletedCompaction: false,
  }),
  { setHeldTurnId: true, clearHeldTurnId: false, failedCleanup: false, noteCompaction: false },
);
push(
  results,
  "delegated-busy",
  delegatedStatusNative({
    requestCount: 1,
    firstBehindOtherWork: true,
    anyBehindOtherWork: true,
    agentFound: true,
    agentName: "Ann",
  }),
  { kind: "busy", agentName: "Ann" },
);
push(
  results,
  "record-page-record",
  browserHostOps.recordPageDecisionNative({ recordsActive: true, placePresent: true }),
  {
    code: "record",
  },
);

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
  throw new Error(`${report.failed} misc sweep seventysix case(s) differ. See ${join(outDir, "report.json")}`);
}
