import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as contextCompactionOps } from "../src/backend/agent/context-compaction-native";
import { operations as mailboxSyncOps } from "../src/backend/agent/mailbox-sync-native";
import { locationToolDecisionNative } from "../src/backend/agent/openbot-tool-router-native";
import { operations as agentServiceOps } from "../src/backend/agent-service-native";
import { operations as appServerClientOps } from "../src/backend/app-server-client-native";
import { pageCursorDecisionNative } from "../src/backend/database/conversation-queries-native";
import { reportProgressNative } from "../src/backend/messaging/messaging-threads-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-seventyfive-native-e2e");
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
  "may-compact-true",
  agentServiceOps.mayCompactNative({
    agentFound: true,
    compactionMode: "auto",
    openOnOtherClient: false,
    sessionMatches: true,
    isMain: true,
    isTask: false,
    isChannel: false,
    usageBlocked: false,
    hasUnfinished: false,
    heldThreadsPresent: false,
    loadedActiveTurn: false,
    workingActiveTurn: false,
    readActiveTurn: false,
    mainContextBusy: false,
    taskBusy: false,
  }),
  { mayCompact: true },
);
push(
  results,
  "report-progress-publish",
  reportProgressNative({
    hasTurn: true,
    hasOrigin: true,
    hasThread: true,
    hasLink: true,
    hasProvider: true,
    updateId: "m1",
    progressMatches: false,
    showsNew: true,
  }),
  { proceed: true, publish: true },
);
push(
  results,
  "check-stalls-end",
  appServerClientOps.checkStallsDecisionNative({
    clocks: [
      {
        silentFor: 1000,
        limitKind: "turn",
        isSubagentParent: false,
        interrupted: false,
        hasSubagentHostRequest: false,
      },
    ],
    toolMs: 5000,
    retryMs: 4000,
    turnMs: 100,
  }),
  { endStalled: [true] },
);
push(
  results,
  "emit-queue-publish",
  mailboxSyncOps.emitQueueDecisionNative({ signatureChanged: false, hasPublished: false }),
  {
    code: "publish",
  },
);
push(
  results,
  "check-compaction-emit",
  contextCompactionOps.checkCompactionNative({
    usedTokens: 950,
    compactionWindow: 1000,
    ineffectiveShare: 0.7,
    ineffectiveLimit: 3,
    ineffectiveCompactions: 2,
  }),
  { code: "incrementEmit", percent: 95 },
);
push(
  results,
  "page-cursor-from-row",
  pageCursorDecisionNative({
    version2: false,
    rowFound: true,
    groupStart: "g1",
    groupFirst: 1,
    groupId: "gid1",
    turnRank: 2,
  }),
  { code: "fromRow", groupStart: "g1", groupFirst: 1, groupId: "gid1", turnRank: 2 },
);
push(
  results,
  "location-tool-channel",
  locationToolDecisionNative({
    agentFound: true,
    parseOk: true,
    linkPresent: false,
    channelPresent: true,
    specPresent: true,
  }),
  { code: "channelChat" },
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
  throw new Error(`${report.failed} misc sweep seventyfive case(s) differ. See ${join(outDir, "report.json")}`);
}
