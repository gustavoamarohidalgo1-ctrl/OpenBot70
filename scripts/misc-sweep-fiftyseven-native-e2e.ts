import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { daemonLineDecisionNative } from "../src/backend/acp-daemon-client-native";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";
import { recordPrefixNative } from "../src/backend/pi-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-fiftyseven-native-e2e");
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
  "history-starts-turn",
  acpHelpersOps.historyBoundaryNative({
    sessionId: "s1",
    sessionUpdate: "user_message_chunk",
    messageId: "m2",
    currentTurnId: "s1:history:000000000041",
    currentUserMessageId: "m1",
    turnHasOutput: true,
    turnSequence: 41,
  }),
  {
    action: "startsTurn",
    turnSequence: 42,
    currentTurnId: "s1:history:000000000042",
    currentUserMessageId: "m2",
    turnHasOutput: true,
  },
);
push(
  results,
  "history-new-turn",
  acpHelpersOps.historyBoundaryNative({
    sessionId: "s1",
    sessionUpdate: "agent_message_chunk",
    messageId: null,
    currentTurnId: null,
    currentUserMessageId: null,
    turnHasOutput: false,
    turnSequence: 3,
  }),
  {
    action: "newTurn",
    turnSequence: 4,
    currentTurnId: "s1:history:000000000004",
    currentUserMessageId: null,
    turnHasOutput: true,
  },
);
push(
  results,
  "session-replay",
  acpHelpersOps.sessionUpdateDecisionNative({
    isPrivateSession: false,
    privateChunkText: null,
    hasReplay: true,
    hasBackground: false,
    hasThread: true,
    activePresent: true,
    confirmsPrompt: false,
    modelRetryTruthy: false,
    sessionUpdateKind: "agent_message_chunk",
    usageUsed: null,
    usageSize: null,
    contextUsed: null,
    compactionRatio: 0.5,
    usageStatus: null,
    finishedCompactionId: null,
    awaitingCommands: false,
    ownReplyOpen: false,
    costCurrency: null,
    costAmount: null,
  }),
  {
    code: "replay",
    markConfirmed: false,
    resetActivity: false,
    modelRetryPath: false,
    endOwnReply: false,
    compactContext: false,
    setCost: false,
    emitUsage: false,
  },
);
push(
  results,
  "session-usage",
  acpHelpersOps.sessionUpdateDecisionNative({
    isPrivateSession: false,
    privateChunkText: null,
    hasReplay: false,
    hasBackground: false,
    hasThread: true,
    activePresent: true,
    confirmsPrompt: true,
    modelRetryTruthy: false,
    sessionUpdateKind: "usage_update",
    usageUsed: 900,
    usageSize: 1000,
    contextUsed: 1000,
    compactionRatio: 0.5,
    usageStatus: null,
    finishedCompactionId: null,
    awaitingCommands: true,
    ownReplyOpen: true,
    costCurrency: "USD",
    costAmount: 1.5,
  }),
  {
    code: "usageUpdate",
    markConfirmed: true,
    resetActivity: true,
    modelRetryPath: false,
    endOwnReply: true,
    compactContext: false,
    setCost: true,
    emitUsage: true,
  },
);
push(
  results,
  "record-ui",
  recordPrefixNative({
    recordType: "extension_ui_request",
    heldRecordsPresent: true,
    profileGenerationPresent: false,
    threadRegistered: true,
    turnPresent: true,
    turnFinishing: false,
  }),
  { code: "uiRequest", noteCompaction: false, holdRecord: false, openTurn: false },
);
push(
  results,
  "record-hold",
  recordPrefixNative({
    recordType: "agent_start",
    heldRecordsPresent: false,
    profileGenerationPresent: false,
    threadRegistered: true,
    turnPresent: true,
    turnFinishing: true,
  }),
  { code: "proceed", noteCompaction: false, holdRecord: true, openTurn: false },
);
push(
  results,
  "daemon-started",
  daemonLineDecisionNative({
    parseOk: true,
    isRecord: true,
    eventType: "started",
    paramsIsRecord: true,
    pidIsNumber: true,
    callbackShapeOk: false,
    stdoutShapeOk: false,
    diagnosticShapeOk: false,
    spawnErrorShapeOk: false,
  }),
  { code: "started" },
);
push(
  results,
  "daemon-other",
  daemonLineDecisionNative({
    parseOk: true,
    isRecord: true,
    eventType: "mystery",
    paramsIsRecord: true,
    pidIsNumber: false,
    callbackShapeOk: false,
    stdoutShapeOk: false,
    diagnosticShapeOk: false,
    spawnErrorShapeOk: false,
  }),
  { code: "other" },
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
  throw new Error(`${report.failed} misc sweep fiftyseven case(s) differ. See ${join(outDir, "report.json")}`);
}
