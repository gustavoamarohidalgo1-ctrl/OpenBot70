import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { observeDecisionNative } from "../src/backend/acp-daemon-client-native";
import { operations as conversationRuntimeOps } from "../src/backend/agent/conversation-runtime-native";
import { operations as turnLifecycleOps } from "../src/backend/agent/turn-lifecycle-native";
import { commitRememberGuardsNative } from "../src/backend/agent-memory-store-native";
import { operations as browserHostOps } from "../src/backend/browser-host-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-fiftyfive-native-e2e");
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
  "observe-turn-started",
  observeDecisionNative({
    heldPresent: true,
    heldRetrying: false,
    isTurnStarted: true,
    turnIdValid: true,
    turnId: "t7",
    isItemActivity: false,
    itemIsPlan: false,
    itemIsReasoning: false,
    itemToolName: null,
    isTurnCompleted: false,
    turnFailed: false,
    isThreadCompacted: false,
  }),
  {
    ignore: false,
    resetHeld: true,
    turnId: "t7",
    itemActivity: false,
    emitRetryRecovered: false,
    markReceived: false,
    markPlan: false,
    markReasoned: false,
    toolName: null,
    clearTurnId: false,
    failedCleanup: false,
    compacted: false,
  },
);
push(
  results,
  "observe-item-activity",
  observeDecisionNative({
    heldPresent: true,
    heldRetrying: true,
    isTurnStarted: false,
    turnIdValid: false,
    turnId: null,
    isItemActivity: true,
    itemIsPlan: true,
    itemIsReasoning: false,
    itemToolName: "search",
    isTurnCompleted: false,
    turnFailed: false,
    isThreadCompacted: false,
  }),
  {
    ignore: false,
    resetHeld: false,
    turnId: null,
    itemActivity: true,
    emitRetryRecovered: true,
    markReceived: true,
    markPlan: true,
    markReasoned: false,
    toolName: "search",
    clearTurnId: false,
    failedCleanup: false,
    compacted: false,
  },
);
push(
  results,
  "observe-completed-failed",
  observeDecisionNative({
    heldPresent: true,
    heldRetrying: false,
    isTurnStarted: false,
    turnIdValid: false,
    turnId: null,
    isItemActivity: false,
    itemIsPlan: false,
    itemIsReasoning: false,
    itemToolName: null,
    isTurnCompleted: true,
    turnFailed: true,
    isThreadCompacted: false,
  }),
  {
    ignore: false,
    resetHeld: false,
    turnId: null,
    itemActivity: false,
    emitRetryRecovered: false,
    markReceived: false,
    markPlan: false,
    markReasoned: false,
    toolName: null,
    clearTurnId: true,
    failedCleanup: true,
    compacted: false,
  },
);
push(
  results,
  "evict-pick-first",
  conversationRuntimeOps.evictPickNative({
    candidates: [
      { currentSame: true, untrimmable: false, allActive: false, hasDeliveryWithoutTurn: false, committed: true },
      { currentSame: true, untrimmable: false, allActive: false, hasDeliveryWithoutTurn: false, committed: true },
    ],
  }),
  { index: 0 },
);
push(
  results,
  "evict-pick-none",
  conversationRuntimeOps.evictPickNative({
    candidates: [
      { currentSame: false, untrimmable: false, allActive: false, hasDeliveryWithoutTurn: false, committed: true },
      { currentSame: true, untrimmable: true, allActive: false, hasDeliveryWithoutTurn: false, committed: true },
    ],
  }),
  { index: -1 },
);
push(
  results,
  "tool-tabs-assemble",
  browserHostOps.toolTabsAssembleNative({
    candidates: [
      { tab: { id: "a", chat: "this" }, canUse: true },
      { tab: { id: "b", chat: "other" }, canUse: true },
      { tab: { id: "c", chat: "this" }, canUse: false },
    ],
    currentActiveTabId: "c",
    otherChatTabs: 3,
    thisChat: "this",
    noChat: "none",
    otherChatTabsNote: "OTHER",
  }),
  {
    tabs: [
      { id: "a", chat: "this" },
      { id: "b", chat: "other" },
    ],
    activeTabId: "b",
    otherChatTabs: 3,
    includeOtherNote: true,
  },
);
push(
  results,
  "commit-created-duplicate",
  commitRememberGuardsNative({
    hasMutationDuplicate: false,
    mutationDuplicateMemoryId: null,
    mutationDuplicateRevision: null,
    duplicatePresent: true,
    duplicateId: "m9",
    duplicateInCreated: false,
    duplicateSelectionRevision: null,
    duplicateSelectionUserControlled: false,
    duplicateSelectionInclusion: null,
    mutationInclusion: "essential",
    hasMutationMemoryId: false,
    currentPresent: false,
    selectionPresent: false,
    selectionRevision: null,
    expectedSelectionRevision: 0,
    selectionUserControlled: false,
    selectionInclusion: null,
  }),
  { skipDuplicate: true, skipUserControlled: false, skipSelection: false, applyInclusionFirst: false },
);
push(
  results,
  "commit-user-controlled",
  commitRememberGuardsNative({
    hasMutationDuplicate: true,
    mutationDuplicateMemoryId: "m1",
    mutationDuplicateRevision: 2,
    duplicatePresent: true,
    duplicateId: "m1",
    duplicateInCreated: false,
    duplicateSelectionRevision: 2,
    duplicateSelectionUserControlled: true,
    duplicateSelectionInclusion: "essential",
    mutationInclusion: "searchable",
    hasMutationMemoryId: true,
    currentPresent: true,
    selectionPresent: true,
    selectionRevision: 5,
    expectedSelectionRevision: 5,
    selectionUserControlled: false,
    selectionInclusion: "essential",
  }),
  { skipDuplicate: false, skipUserControlled: true, skipSelection: false, applyInclusionFirst: true },
);
push(
  results,
  "delta-agent-message",
  turnLifecycleOps.handleDeltaNative({
    method: "item/agentMessage/delta",
    deltaNonBlank: true,
    itemTypeCommentary: false,
    messageTextEmpty: false,
  }),
  { markAgent: true, markAny: true, traceKind: "message", skipEmptySummaryPart: false },
);
push(
  results,
  "delta-summary-part",
  turnLifecycleOps.handleDeltaNative({
    method: "item/reasoning/summaryPartAdded",
    deltaNonBlank: true,
    itemTypeCommentary: false,
    messageTextEmpty: true,
  }),
  { markAgent: false, markAny: true, traceKind: "reasoning", skipEmptySummaryPart: true },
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
  throw new Error(`${report.failed} misc sweep fiftyfive case(s) differ. See ${join(outDir, "report.json")}`);
}
