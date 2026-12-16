import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as channelGraphOps } from "../src/backend/channel-graph-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "channel-methods-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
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
  "handoff-targets",
  parsed(
    channelGraphOps.handoffTargetsNative({
      archivedOnly: false,
      archivedIds: ["ch-old"],
      channels: [
        { id: "ch-1", name: "team", title: "Team", instructions: "help", leadAgentId: "a1", members: ["a1", "a2"] },
        { id: "ch-old", name: "old", title: "Old", instructions: "", leadAgentId: null, members: [] },
      ],
      agentNames: [
        ["a1", "Ada"],
        ["a2", "Ben"],
      ],
    }),
  ),
  [
    {
      id: "ch-1",
      name: "team",
      title: "Team",
      instructions: "help",
      leadAgentId: "a1",
      members: [
        { agentId: "a1", name: "Ada" },
        { agentId: "a2", name: "Ben" },
      ],
    },
  ],
);
push(results, "eligible-members", parsed(channelGraphOps.eligibleMembersNative(["a1", "ghost", "a2"], ["a1", "a2"])), [
  "a1",
  "a2",
]);
push(
  results,
  "new-task",
  parsed(
    channelGraphOps.newTaskNative({
      id: "task-1",
      channelId: "ch-1",
      messageId: "msg-1",
      instruction: "do it",
      ownerAgentId: "a1",
      expectedResult: "Complete the requested work and report the result.",
    }),
  ),
  {
    id: "task-1",
    channelId: "ch-1",
    parentTaskId: null,
    rootTaskId: "task-1",
    ownerAgentId: "a1",
    requestMessageId: "msg-1",
    instruction: "do it",
    attachmentDraftIds: [],
    expectedResult: "Complete the requested work and report the result.",
    sourceMessageIds: ["msg-1"],
    dependencies: [],
    resources: [],
    state: "queued",
    revision: 0,
    assignmentCount: 0,
    error: null,
  },
);
push(
  results,
  "routing-state",
  channelGraphOps.routingStateNative({
    channel: { archived: false, title: "Team", instructions: "help", members: [{ agentId: "a1" }], leadAgentId: "a1" },
    tasks: [{ id: "t1", revision: 2, ownerAgentId: "a1", state: "running", extra: "drop" }],
    assignments: [{ id: "as1", agentId: "a1", taskRevision: 2, pendingRevision: 3, state: "running", extra: 1 }],
  }),
  JSON.stringify({
    archived: false,
    title: "Team",
    instructions: "help",
    members: [{ agentId: "a1" }],
    leadAgentId: "a1",
    tasks: [{ id: "t1", revision: 2, ownerAgentId: "a1", state: "running" }],
    assignments: [{ id: "as1", agentId: "a1", taskRevision: 2, pendingRevision: 3, state: "running" }],
  }),
);
push(
  results,
  "channel-message",
  parsed(
    channelGraphOps.channelMessageNative({
      id: "msg-9",
      channelId: "ch-1",
      taskId: "task-1",
      author: { kind: "member", id: "mem-1", name: "Jo" },
      text: "hello",
      createdAt: "2026-01-01T00:00:00.000Z",
      itemType: null,
    }),
  ),
  {
    id: "msg-9",
    channelId: "ch-1",
    taskId: "task-1",
    author: { kind: "member", id: "mem-1", name: "Jo" },
    sequence: 0,
    superseded: false,
    message: {
      id: "msg-9",
      text: "hello",
      author: "user",
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "completed",
    },
  },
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
  throw new Error(`${report.failed} channel method case(s) differ. See ${join(outDir, "report.json")}`);
}
