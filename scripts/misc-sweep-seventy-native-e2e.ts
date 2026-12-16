import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reserveDecisionNative } from "../src/backend/agent/browser-uploads-native";
import { operations as drainSchedulerOps } from "../src/backend/agent/drain-scheduler-native";
import { operations as mailboxSyncOps } from "../src/backend/agent/mailbox-sync-native";
import { operations as agentServiceOps } from "../src/backend/agent-service-native";
import { probeEnvMergeNative } from "../src/backend/claude-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-seventy-native-e2e");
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
  "live-voice-completed",
  agentServiceOps.liveVoiceReplyNative({
    deliveryFound: true,
    status: "completed",
    errorText: null,
    turnId: "t1",
    answerText: "done",
  }),
  { code: "completed", text: "done", turnId: "t1" },
);
push(
  results,
  "probe-env-merge",
  probeEnvMergeNative({
    stateEntries: [
      { key: "A", value: "1", present: true },
      { key: "B", value: null, present: false },
    ],
    environmentEntries: [{ key: "A", value: "2" }],
  }),
  { env: { A: "2" } },
);
push(
  results,
  "report-hold-proceed",
  drainSchedulerOps.reportHoldDecisionNative({
    alreadyReported: false,
    hasNextQueued: true,
    isEndpointReload: true,
    isUsageLimit: false,
    providerPresent: false,
  }),
  { proceed: true, emitQueue: true, signInWait: false, announceUsage: false },
);
push(
  results,
  "reserve-too-many-inputs",
  reserveDecisionNative({
    sameInputActive: false,
    rootsSize: 3,
    reservedNewInputs: 1,
    additionalInput: 1,
    maxInputsPerTab: 4,
    tabBytes: 0,
    maxBytesPerTab: 100,
    totalBytes: 0,
    maxBytesTotal: 100,
  }),
  { code: "tooManyInputs" },
);
push(results, "reconcile-persist", mailboxSyncOps.reconcileThreadDecisionNative({ sameContent: false }), {
  persist: true,
});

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
  throw new Error(`${report.failed} misc sweep seventy case(s) differ. See ${join(outDir, "report.json")}`);
}
