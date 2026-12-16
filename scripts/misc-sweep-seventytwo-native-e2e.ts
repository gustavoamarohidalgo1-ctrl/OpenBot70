import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  flushTerminalDecisionNative,
  reconcileSkipFlagsNative,
} from "../src/backend/agent/hosted-site-coordinator-native";
import { pinsPlanNative } from "../src/backend/agent/message-pins-native";
import { duplicationDecisionNative } from "../src/backend/agent-store-native";
import { operations as channelStoreOps } from "../src/backend/channel-store-native";
import { retriesAfterRestartNative } from "../src/backend/routine-schedule-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-seventytwo-native-e2e");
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

push(results, "flush-terminal-delete-deliver", flushTerminalDecisionNative({ recordOk: false, tryRecordOk: true }), {
  deletePending: true,
  deliver: true,
});
push(
  results,
  "reconcile-skip-flags",
  reconcileSkipFlagsNative({
    pendingPairs: [{ agentId: "a1", operationId: "op1" }],
    events: [
      { agentId: "a1", operationId: "op1" },
      { agentId: "a1", operationId: "op2" },
    ],
  }),
  { skipFlags: [true, false] },
);
push(
  results,
  "channel-list-summaries",
  channelStoreOps.listSummariesNative({
    rows: [
      {
        channel: { id: "c1", members: [{ agentId: "a1" }] },
        unreadCount: 2,
        activeTasks: 1,
        openTasks: 3,
        latest: {
          authorName: "Ann",
          authorKind: "agent",
          authorId: "a1",
          status: "completed",
          text: "hi",
          at: "2026-01-01T00:00:00.000Z",
        },
        memberAgentIds: ["a1"],
        threads: [
          { agentId: "a1", threadId: "t1" },
          { agentId: "a2", threadId: "t2" },
        ],
      },
    ],
  }),
  {
    summaries: [
      {
        id: "c1",
        members: [{ agentId: "a1" }],
        unreadCount: 2,
        activeTasks: 1,
        openTasks: 3,
        lastMessage: {
          authorName: "Ann",
          author: { kind: "agent", id: "a1" },
          status: "completed",
          text: "hi",
          at: "2026-01-01T00:00:00.000Z",
        },
        threads: [{ agentId: "a1", threadId: "t1" }],
      },
    ],
  },
);
push(
  results,
  "pins-plan",
  pinsPlanNative({
    agentFound: true,
    agentThreadId: "t0",
    pins: [
      { threadId: "t0", canPin: true, message: { id: "m1" }, thread: { taskId: "task1", title: "T" } },
      { threadId: "t1", canPin: false, message: { id: "m2" }, thread: null },
    ],
  }),
  { found: true, pins: [{ message: { id: "m1" }, thread: null }] },
);
push(
  results,
  "duplication-decision",
  duplicationDecisionNative({ receiptFound: true, receiptValid: true, agentFound: false }),
  { code: "agentGone" },
);
push(
  results,
  "retries-after-restart",
  retriesAfterRestartNative({
    runFound: true,
    runScheduled: true,
    runHasSource: false,
    runStatusEligible: true,
    routineFound: true,
    missedRunOnce: true,
    triggerIsSchedule: true,
    triggerIdMatches: true,
    routineUpdatedAfterRun: false,
    triggerOnce: true,
    routineActive: false,
    nextRunInFuture: false,
    hasLaterScheduled: false,
  }),
  { retries: true },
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
  throw new Error(`${report.failed} misc sweep seventytwo case(s) differ. See ${join(outDir, "report.json")}`);
}
