import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROUTINE_QUIET_ANSWER_ITEM_TYPE } from "@openbot/contracts/ipc";
import { channelCaptureMessageAllNative } from "../src/backend/channel-capture-message-native";
import { type CaptureMessageContext, captureMessageDecision } from "../src/backend/channel-service";

const outDir = join(import.meta.dir, "..", ".openbot-build", "channel-capture-message-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
}

function withDisabled<T>(run: () => T): T {
  process.env.OPENBOT_CHANNEL_CAPTURE_MESSAGE_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_CHANNEL_CAPTURE_MESSAGE_DISABLED;
  }
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const assignment = {
  id: "as1",
  channelId: "c1",
  taskId: "task1",
  agentId: "a1",
  taskRevision: 1,
  requestMessageId: "req1",
  deliveryId: "d1",
  turnId: "t1",
  state: "running",
  throughSequence: 0,
  summaryVersion: 1,
  awaitedTaskIds: [],
  pendingRevision: null,
  pendingOutcome: null,
};
const task = {
  id: "task1",
  channelId: "c1",
  requestMessageId: "req1",
  rootTaskId: "task1",
  parentTaskId: null,
  dependencies: [],
  state: "running",
  revision: 1,
};

function makeContext(overrides: Partial<CaptureMessageContext>): CaptureMessageContext {
  const base = {
    message: {
      id: "m1",
      author: "assistant",
      turnId: "t1",
      itemType: "agentMessage",
      text: "hello",
      status: "completed",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    channelId: "c1",
    snapshotAgentId: "a1",
    snapshotActiveTurnId: null,
    authorName: "Amy",
    candidate: true,
    note: null,
    existingMessage: null,
    existingResultNote: null,
    hasProviderTurn: false,
    ownerAssignment: assignment,
    lateAssignment: null,
    activeAssignment: assignment,
    turnIdFilterSet: false,
    transformedText: "hello",
    isNoUpdateMarker: false,
    provisionalAnswers: true,
    quietTurn: false,
    isTextAnswer: true,
    archived: false,
    routineQuietType: ROUTINE_QUIET_ANSWER_ITEM_TYPE,
    resultNoteSuffix: ":result",
    tasksByAssignment: { as1: task },
    resultsByAssignment: { as1: null },
    resultIsEndByAssignment: { as1: false },
    endRepliesByAssignment: { as1: null },
    shownByAssignment: { as1: false },
    replyTaskByAssignment: { as1: false },
    activeFlagsByAssignment: { as1: true },
  };
  const context: CaptureMessageContext = JSON.parse(JSON.stringify({ ...base, ...overrides }));
  return context;
}

const cases: Case[] = [
  {
    name: "capture-push",
    run: () => captureMessageDecision(makeContext({})),
    native: () => channelCaptureMessageAllNative(JSON.parse(JSON.stringify(makeContext({})))),
  },
  {
    name: "capture-skip-pending",
    run: () => captureMessageDecision(makeContext({ note: "pending" })),
    native: () => channelCaptureMessageAllNative(JSON.parse(JSON.stringify(makeContext({ note: "pending" })))),
  },
  {
    name: "capture-skip-non-candidate",
    run: () => captureMessageDecision(makeContext({ candidate: false })),
    native: () => channelCaptureMessageAllNative(JSON.parse(JSON.stringify(makeContext({ candidate: false })))),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = withDisabled(() => entry.run());
  const native = entry.native();
  const wired = entry.run();
  const fallback = withDisabled(() => entry.run());
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
}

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
  throw new Error(
    `${report.failed} channel-capture-message-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
