import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";
import { operations as contextCompactionOps } from "../src/backend/agent/context-compaction-native";
import { operations as turnLifecycleOps } from "../src/backend/agent/turn-lifecycle-native";
import { operations as codexDaemonOps } from "../src/backend/codex-daemon-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-fiftytwo-native-e2e");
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
  "update-budget-pressured",
  contextCompactionOps.updateBudgetNative({
    usedTokens: 900,
    contextWindow: 1000,
    compactionWindow: 800,
    existing: null,
    afterCompaction: false,
    threshold: 0.8,
    ineffectiveShare: 0.7,
    stoppedFlag: false,
    minimumGrowthValue: 50,
  }),
  {
    budget: {
      pending: true,
      phase: "idle",
      compactionTurnId: null,
      lastCompactedTokens: null,
      ineffectiveCompactions: 0,
      failedCompactions: 0,
      awaitingUsage: false,
      compactionResultTokens: null,
      repeatedCompactions: 0,
      usedTokens: 900,
      contextWindow: 1000,
      compactionWindow: 800,
    },
    afterCompaction: false,
  },
);
push(
  results,
  "update-budget-calm",
  contextCompactionOps.updateBudgetNative({
    usedTokens: 100,
    contextWindow: 1000,
    compactionWindow: 800,
    existing: {
      awaitingUsage: true,
      compactionResultTokens: null,
      compactionTurnId: null,
      compactionWindow: 800,
      contextWindow: 1000,
      failedCompactions: 2,
      ineffectiveCompactions: 3,
      lastCompactedTokens: 50,
      pending: true,
      phase: "idle",
      repeatedCompactions: 1,
      usedTokens: 50,
    },
    afterCompaction: true,
    threshold: 0.8,
    ineffectiveShare: 0.7,
    stoppedFlag: false,
    minimumGrowthValue: 50,
  }),
  {
    budget: {
      awaitingUsage: false,
      compactionResultTokens: 100,
      compactionTurnId: null,
      compactionWindow: 800,
      contextWindow: 1000,
      failedCompactions: 0,
      ineffectiveCompactions: 0,
      lastCompactedTokens: null,
      pending: false,
      phase: "idle",
      repeatedCompactions: 1,
      usedTokens: 100,
    },
    afterCompaction: true,
  },
);
push(
  results,
  "codex-line-request",
  codexDaemonOps.codexHandleDaemonLineNative({
    parseOk: true,
    isRecord: true,
    eventType: "request",
    paramsIsRecord: true,
    methodIsString: true,
    messageIsString: false,
    threadIdIsString: false,
    requestShapeOk: true,
    idIsNumber: false,
    hasPending: false,
    errorIsRecord: false,
  }),
  "request",
);
push(
  results,
  "ext-notification-retry",
  acpHelpersOps.extNotificationNative({
    compactionPresent: false,
    retryPresent: true,
    threadPresent: true,
    turnPresent: true,
    turnCompleting: false,
    turnStopped: false,
    failurePresent: false,
    closedRecently: false,
    closingDiagnostic: false,
    failureThreadPresent: false,
    childMethodMatches: false,
    hasChildUpdates: false,
  }),
  "retry",
);
push(
  results,
  "confirms-prompt",
  acpHelpersOps.confirmsPromptNative({
    sessionUpdate: "user_message_chunk",
    hasRetryUpdate: false,
    modelRetryTrue: true,
    confirmingUpdates: ["user_message_chunk"],
  }),
  true,
);
push(
  results,
  "prompt-may-be-lost",
  acpHelpersOps.promptMayBeLostNative({
    statusCompleted: false,
    keepsFailedPrompts: true,
    sessionLost: true,
    isSessionNotFound: false,
    statusFailed: false,
    promptConfirmed: false,
  }),
  true,
);
push(
  results,
  "apply-subagents-track-only",
  turnLifecycleOps.applySubagentsDecisionNative({
    messageFound: false,
    runningHasTurn: false,
    storedPresent: false,
    noRunningForAgentThread: true,
    unreadCandidates: [],
    statesEqual: false,
  }),
  { action: "trackOnly", unreadKeys: [], statesEqual: false },
);
push(
  results,
  "apply-subagents-proceed",
  turnLifecycleOps.applySubagentsDecisionNative({
    messageFound: true,
    runningHasTurn: true,
    storedPresent: false,
    noRunningForAgentThread: true,
    unreadCandidates: [
      { subagentId: "s1", background: true, status: "completed", previousRunning: true },
      { subagentId: "s2", background: false, status: "completed", previousRunning: true },
    ],
    statesEqual: true,
  }),
  { action: "proceed", unreadKeys: ["s1"], statesEqual: true },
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
  throw new Error(`${report.failed} misc sweep fiftytwo case(s) differ. See ${join(outDir, "report.json")}`);
}
