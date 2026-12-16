import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { abandonStartDecisionNative } from "../src/backend/agent-data/agent-database-supervisor-native";
import { operations as agentServiceOps } from "../src/backend/agent-service-native";
import { restoreRosterDecisionNative } from "../src/backend/agent-store-native";
import { pendingReturnDecisionNative } from "../src/backend/channel-service-native";
import { operations as piRpcOps } from "../src/backend/pi-rpc-native";
import { transitionRetryDecisionNative } from "../src/backend/routine-schedule-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-eighty-native-e2e");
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
  "failure-text-classify",
  piRpcOps.failureTextBranchNative({
    messagePresent: true,
    providerIsPi: true,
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
  "pending-return-include",
  pendingReturnDecisionNative({
    returnedFlag: true,
    handledFlag: false,
    pausedNoted: false,
    movedFlag: false,
    requestFound: true,
    requesterFound: true,
  }),
  { action: "include" },
);
push(
  results,
  "deletion-target-proceed",
  agentServiceOps.deletionTargetDecisionNative({
    agentFound: true,
    taskIdPresent: true,
    taskOwned: true,
    agentThreadPresent: true,
    snapshotThreadPresent: true,
    messageFound: true,
  }),
  { code: "proceed" },
);
push(
  results,
  "abandon-start-retry",
  abandonStartDecisionNative({
    generationMatches: true,
    disposed: false,
    nextFailures: 3,
    baseDelayMs: 100,
    maxDelayMs: 1000,
  }),
  { proceed: true, retryAfterMs: 200, messageKind: "unavailable" },
);
push(
  results,
  "transition-retry-proceed",
  transitionRetryDecisionNative({
    deliveryIdPresent: true,
    currentFound: true,
    currentStatus: "needs-attention",
    targetStatus: "running",
  }),
  { proceed: true },
);
push(
  results,
  "restore-roster-proceed",
  restoreRosterDecisionNative({ replayedCount: 5, readableCount: 4, restoredCount: 2 }),
  { code: "proceed", droppedCount: 1, restoredCount: 2 },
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
  throw new Error(`${report.failed} misc sweep eighty case(s) differ. See ${join(outDir, "report.json")}`);
}
