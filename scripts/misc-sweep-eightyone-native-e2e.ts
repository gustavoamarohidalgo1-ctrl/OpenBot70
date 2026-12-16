import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as bootRecoveryOps } from "../src/backend/agent/boot-recovery-native";
import { operations as mailboxSyncOps } from "../src/backend/agent/mailbox-sync-native";
import { operations as agentServiceOps } from "../src/backend/agent-service-native";
import { operations as databaseCoreOps } from "../src/backend/database/database-core-native";
import { runsWithoutDeliveryGuardNative } from "../src/backend/routine-results/routine-result-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-eightyone-native-e2e");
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
  "tag-thread-running",
  agentServiceOps.tagThreadStateNative({
    threadIdPresent: true,
    taskOwned: true,
    taskState: "running",
    taskOutcome: null,
  }),
  { code: "running", shareTab: true },
);
push(results, "report-failure-cause", agentServiceOps.reportFailureCauseNative({ contextCauseCode: null }), {
  useContext: false,
});
push(results, "runs-without-delivery-guard", runsWithoutDeliveryGuardNative({ hasDestinations: false }), {
  hasDestinations: false,
});
push(
  results,
  "sync-delivery-set-turn",
  mailboxSyncOps.syncDeliveryDecisionNative({
    contextFound: true,
    messageFound: true,
    planTurnId: null,
    resumeTurnId: "t9",
    deliveryTurnId: "t2",
    deliveryId: "d1",
  }),
  { code: "setTurnId", resolvedTurnId: "t9", updateNotes: true },
);
push(
  results,
  "reserve-sequence-block",
  databaseCoreOps.reserveSequenceNative({ stored: 5, reservedThrough: 10, lastReserved: 7, blockSize: 100 }),
  { next: 8, through: 10, needsUpdate: false },
);
push(
  results,
  "boot-thread-register-channel",
  bootRecoveryOps.threadContextDecisionNative({
    kind: "execution",
    agentFound: true,
    sameThread: false,
    hasChannel: true,
  }),
  { action: "registerChannel" },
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
  throw new Error(`${report.failed} misc sweep eightyone case(s) differ. See ${join(outDir, "report.json")}`);
}
