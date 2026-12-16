import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { historyItemActionNative } from "../src/backend/acp-daemon-client-native";
import { resetFastModeNative } from "../src/backend/agent-store-native";
import { operations as appServerClientOps } from "../src/backend/app-server-client-native";
import { operations as browserLocationOps } from "../src/backend/browser-location-native";
import { bridgeToolNamesNative } from "../src/backend/claude-daemon-client-native";
import { operations as threadEventCompactionOps } from "../src/backend/database/thread-event-compaction-native";
import { operations as museDaemonClientOps } from "../src/backend/muse-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-sixtyeight-native-e2e");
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

push(results, "mint-prefix", museDaemonClientOps.mintCommandPrefixNative({ nowMs: 1000, lastMs: 2000, sequence: 3 }), {
  now: 2000,
  sequence: 4,
  timeBytes: [0, 0, 0, 0, 7, 208],
  versionByte: 112,
  sequenceByte: 4,
});
push(
  results,
  "history-item-thought-answer",
  historyItemActionNative({
    leadingTagged: true,
    redactedType: "agentMessage",
    redactedPhase: "final_answer",
    textPresent: true,
    splitFound: true,
    splitThoughtPresent: true,
    splitAnswerPresent: true,
  }),
  { action: "pushThoughtAnswer" },
);
push(
  results,
  "ask-auto-allow",
  browserLocationOps.askDecisionNative({
    decisionMatches: false,
    pendingMatches: false,
    alwaysAllowed: true,
  }),
  { code: "autoAllow" },
);
push(
  results,
  "observe-subagents-stop",
  appServerClientOps.observeSubagentsDecisionNative({
    methodStarted: true,
    turnIdValid: true,
    parentPresent: true,
    parentStopped: true,
    interrupted: false,
    itemMethodMatch: false,
    itemIsRecord: false,
  }),
  { code: "stopTurn" },
);
push(
  results,
  "observe-turn-clock-start",
  appServerClientOps.observeTurnClockDecisionNative({
    isCompleted: false,
    turnKeyPresent: true,
    isStarted: true,
    turnIdValid: true,
    clockPresent: false,
    itemValid: false,
    outputExcluded: false,
    isItemStarted: false,
    isItemCompleted: false,
  }),
  { code: "startClock", trackItem: "none" },
);
push(
  results,
  "bridge-names",
  bridgeToolNamesNative({
    channelTools: true,
    visibleNames: ["ask_user", "search"],
    channelToolNames: ["channel_reply", "other", "channel_result"],
  }),
  { names: ["search", "channel_reply", "channel_result"] },
);
push(
  results,
  "reset-fast-mode",
  resetFastModeNative({
    alreadyDone: false,
    agents: [
      { id: "a1", providerIsClaude: true, fastMode: true },
      { id: "a2", providerIsClaude: false, fastMode: true },
    ],
  }),
  { code: "proceed", agentIds: ["a1"] },
);
push(results, "compact-guard-done", threadEventCompactionOps.compactCurrentGuardNative({ currentPresent: false }), {
  currentPresent: false,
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
  throw new Error(`${report.failed} misc sweep sixty-eight case(s) differ. See ${join(outDir, "report.json")}`);
}
