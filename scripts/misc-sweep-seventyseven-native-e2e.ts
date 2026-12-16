import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as customEndpointsOps } from "../src/backend/agent/custom-endpoints-native";
import { operations as drainSchedulerOps } from "../src/backend/agent/drain-scheduler-native";
import { operations as mailboxSyncOps } from "../src/backend/agent/mailbox-sync-native";
import { operations as providerRuntimeOps } from "../src/backend/agent/provider-runtime-native";
import { operations as turnLifecycleOps } from "../src/backend/agent/turn-lifecycle-native";
import { readThreadsDecisionNative } from "../src/backend/agent-history-transfer-native";
import { operations as conversationReadStoreOps } from "../src/backend/conversation-read-store-native";
import { routineMutationRouteNative } from "../src/backend/routine-schedule-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-seventyseven-native-e2e");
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
  "set-status-plan",
  providerRuntimeOps.setStatusPlanNative({
    hasProvidersPatch: true,
    rows: [
      { state: "available", rowOff: false, currentState: "checking", currentOffNotTrue: true },
      { state: "not-installed", rowOff: false, currentState: "available", currentOffNotTrue: true },
    ],
  }),
  { availableIndices: [0], deleteIndices: [1], unready: true },
);
push(
  results,
  "task-report-waiting",
  drainSchedulerOps.taskReportWaitingNative({
    guardsPass: true,
    busy: false,
    requests: [
      { hasReply: false, heldByTask: false, senderIds: ["a1"] },
      { hasReply: true, heldByTask: false, senderIds: ["a2"] },
      { hasReply: false, heldByTask: false, senderIds: ["a1", "a3"] },
    ],
  }),
  { senderIds: ["a1", "a3"] },
);
push(
  results,
  "forget-agent-plan",
  turnLifecycleOps.forgetAgentPlanNative({
    agentId: "a1",
    subagentTurnIds: ["t1"],
    waitingThreads: [
      { threadId: "w1", agentId: "a1" },
      { threadId: "w2", agentId: "a2" },
    ],
    lastResultsKeys: [],
    imageLimitedKeys: [],
    codexChildren: [],
    stopNotes: [],
    stoppedTaskDeliveries: [],
  }),
  {
    subagentThreadIds: ["t1"],
    waitingThreadIds: ["w1"],
    lastResultKeys: [],
    imageLimitedKeys: [],
    codexChildIds: [],
    stopNoteThreadIds: [],
    stoppedDeliveryIds: [],
  },
);
push(results, "migration-cursor", conversationReadStoreOps.migrationCursorNative({ cursorFound: true, cursor: "m1" }), {
  cursorFound: true,
  cursor: "m1",
});
push(
  results,
  "added-endpoint-models",
  customEndpointsOps.addedEndpointModelsNative({
    endpointsEmpty: false,
    options: [
      {
        isCustomHarness: true,
        separatorIndex: 3,
        endpointMatches: true,
        alreadySaved: false,
        inUseHas: false,
      },
      {
        isCustomHarness: true,
        separatorIndex: 0,
        endpointMatches: false,
        alreadySaved: false,
        inUseHas: false,
      },
    ],
  }),
  { addedIndices: [0] },
);
push(results, "persist-changes-guard", mailboxSyncOps.persistChangesGuardNative({ changedCount: 0, removedCount: 2 }), {
  persist: true,
});
push(results, "routine-route-direct", routineMutationRouteNative({ recordConversationEventFalse: true }), {
  useDirect: true,
});
push(results, "read-threads-main", readThreadsDecisionNative({ mainThreadIdPresent: true, mainMessagesCount: 2 }), {
  includeMain: true,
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
  throw new Error(`${report.failed} misc sweep seventyseven case(s) differ. See ${join(outDir, "report.json")}`);
}
