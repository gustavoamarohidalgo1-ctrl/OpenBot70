import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ChannelMessage, ChannelTask } from "@openbot/contracts/ipc";
import { channelRequester, channelWorkOwners, requestPerson } from "../src/backend/channel-management";
import { channelDraftChangeNative } from "../src/backend/channel-management-draft-native";
import {
  type ChannelAuthorSummary,
  type ChannelTaskSummary,
  operations as channelManagementOps,
} from "../src/backend/channel-management-native";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("channel-management", () => resolve(import.meta.dirname, "../native/target/release"));

function taskRequest(task: ChannelTaskSummary): ChannelTaskSummary | undefined {
  if (typeof task.id !== "string") return undefined;
  if (task.parentTaskId !== null && typeof task.parentTaskId !== "string") return undefined;
  if (task.ownerAgentId !== null && typeof task.ownerAgentId !== "string") return undefined;
  return { id: task.id, parentTaskId: task.parentTaskId, ownerAgentId: task.ownerAgentId };
}

function channelWorkOwnersNative(task: ChannelTaskSummary, tasks: readonly ChannelTaskSummary[]): string[] | undefined {
  const taskPart = taskRequest(task);
  if (taskPart === undefined) return undefined;
  const taskParts: ChannelTaskSummary[] = [];
  for (const entry of tasks) {
    const part = taskRequest(entry);
    if (part === undefined) return undefined;
    taskParts.push(part);
  }
  return callNative.select("strings", { op: "workOwners", task: taskPart, tasks: taskParts }, "owners");
}

function requestPersonNative(message: ChannelAuthorSummary | null): { id: string; name: string } | null | undefined {
  if (message !== null) {
    if (
      typeof message.authorKind !== "string" ||
      typeof message.authorId !== "string" ||
      typeof message.authorName !== "string"
    ) {
      return undefined;
    }
  }
  return callNative.decode("requestPersonNative", { op: "requestPerson", message });
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "channel-management-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function messageOf(kind: "member" | "agent" | "coordinator", id: string, name: string): ChannelMessage {
  return {
    id: "message-1",
    channelId: "channel-1",
    sequence: 1,
    author: { kind, id, name },
    taskId: null,
    superseded: false,
    message: {
      id: "message-1",
      text: "hi",
      createdAt: "t1",
      author: "user",
      status: "completed",
    },
  };
}

const personCases: Array<{
  name: string;
  message: ChannelMessage | null;
  expected: { id: string; name: string } | null;
  nativeExpected: boolean;
}> = [
  { name: "null-message", message: null, expected: null, nativeExpected: true },
  {
    name: "member",
    message: messageOf("member", "user-1", "Ana"),
    expected: { id: "user-1", name: "Ana" },
    nativeExpected: true,
  },
  {
    name: "member-routine-id",
    message: messageOf("member", "routine:abc", "Ana"),
    expected: null,
    nativeExpected: true,
  },
  { name: "member-agent-id", message: messageOf("member", "agent:xyz", "Ana"), expected: null, nativeExpected: true },
  { name: "agent-author", message: messageOf("agent", "user-1", "Ana"), expected: null, nativeExpected: true },
  {
    name: "coordinator-author",
    message: messageOf("coordinator", "user-1", "Ana"),
    expected: null,
    nativeExpected: true,
  },
  {
    name: "routine-no-colon",
    message: messageOf("member", "routine", "Ana"),
    expected: { id: "routine", name: "Ana" },
    nativeExpected: true,
  },
  {
    name: "agentx-id",
    message: messageOf("member", "agentx", "Ana"),
    expected: { id: "agentx", name: "Ana" },
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    message: messageOf("member", "user-1", "Café Ana"),
    expected: { id: "user-1", name: "Café Ana" },
    nativeExpected: false,
  },
];

for (const entry of personCases) {
  const expected = requestPerson(entry.message);
  const actual = requestPerson(entry.message);
  const summary = entry.message
    ? {
        authorKind: entry.message.author.kind,
        authorId: entry.message.author.id,
        authorName: entry.message.author.name,
      }
    : null;
  const native = requestPersonNative(summary);
  record(
    `person:${entry.name}`,
    same(actual, expected) &&
      same(expected, entry.expected) &&
      (entry.nativeExpected ? same(native, entry.expected) : native === undefined),
    native !== undefined,
  );
}

function taskOf(
  id: string,
  parentTaskId: string | null,
  ownerAgentId: string | null,
  rootTaskId?: string,
): ChannelTask {
  return {
    id,
    channelId: "channel-1",
    parentTaskId,
    rootTaskId: rootTaskId ?? id,
    ownerAgentId,
    requestMessageId: `request-${id}`,
    instruction: "",
    attachmentDraftIds: [],
    expectedResult: "",
    sourceMessageIds: [],
    dependencies: [],
    resources: [],
    state: "running",
    revision: 1,
    assignmentCount: 0,
    error: null,
  };
}

function summaryOf(task: ChannelTask): ChannelTaskSummary {
  return { id: task.id, parentTaskId: task.parentTaskId, ownerAgentId: task.ownerAgentId };
}

const chainCase = () => [
  taskOf("root", null, "owner-root"),
  taskOf("mid", "root", "owner-mid"),
  taskOf("leaf", "mid", "owner-leaf"),
];

const ownerCases: Array<{
  name: string;
  task: ChannelTask;
  tasks: ChannelTask[];
  expected: string[];
  nativeExpected: boolean;
}> = [
  {
    name: "single",
    task: taskOf("only", null, "owner-1"),
    tasks: [taskOf("only", null, "owner-1")],
    expected: ["owner-1"],
    nativeExpected: true,
  },
  {
    name: "chain-dedup-order",
    task: taskOf("leaf", "mid", "owner-leaf"),
    tasks: [
      taskOf("root", null, "owner-root"),
      taskOf("mid", "root", "owner-mid"),
      taskOf("leaf", "mid", "owner-leaf"),
      taskOf("other", null, "owner-other"),
    ],
    expected: ["owner-leaf", "owner-mid", "owner-root"],
    nativeExpected: true,
  },
  {
    name: "cycle",
    task: taskOf("a", "b", "owner-a"),
    tasks: [taskOf("a", "b", "owner-a"), taskOf("b", "a", "owner-b")],
    expected: ["owner-a", "owner-b"],
    nativeExpected: true,
  },
  {
    name: "self-parent",
    task: taskOf("a", "a", "owner-a"),
    tasks: [taskOf("a", "a", "owner-a")],
    expected: ["owner-a"],
    nativeExpected: true,
  },
  {
    name: "missing-parent",
    task: taskOf("leaf", "missing", "owner-leaf"),
    tasks: [taskOf("leaf", "missing", "owner-leaf")],
    expected: ["owner-leaf"],
    nativeExpected: true,
  },
  {
    name: "task-not-in-list",
    task: taskOf("leaf", "mid", "owner-leaf"),
    tasks: [taskOf("mid", null, "owner-mid")],
    expected: ["owner-leaf", "owner-mid"],
    nativeExpected: true,
  },
  {
    name: "null-owner-mid-chain",
    task: taskOf("leaf", "mid", null),
    tasks: [taskOf("mid", "root", "owner-mid"), taskOf("root", null, "owner-root")],
    expected: ["owner-mid", "owner-root"],
    nativeExpected: true,
  },
  {
    name: "empty-owner-skipped",
    task: taskOf("leaf", "mid", ""),
    tasks: [taskOf("mid", null, "owner-mid")],
    expected: ["owner-mid"],
    nativeExpected: true,
  },
  {
    name: "duplicate-owner",
    task: taskOf("leaf", "mid", "same-owner"),
    tasks: [taskOf("mid", "root", "same-owner"), taskOf("root", null, "owner-root")],
    expected: ["same-owner", "owner-root"],
    nativeExpected: true,
  },
  {
    name: "duplicate-ids-first-wins",
    task: taskOf("leaf", "p", "owner-leaf"),
    tasks: [taskOf("p", null, "first-owner"), taskOf("p", "x", "second-owner"), taskOf("x", null, "owner-x")],
    expected: ["owner-leaf", "first-owner"],
    nativeExpected: true,
  },
  {
    name: "empty-parent-id",
    task: taskOf("leaf", "", "owner-leaf"),
    tasks: [taskOf("leaf", "", "owner-leaf")],
    expected: ["owner-leaf"],
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    task: taskOf("leaf", "mid", "owner-café"),
    tasks: [taskOf("mid", null, "owner-mid")],
    expected: ["owner-café", "owner-mid"],
    nativeExpected: false,
  },
];

for (const entry of ownerCases) {
  const expected = [...channelWorkOwners(entry.task, entry.tasks)];
  const actual = [...channelWorkOwners(entry.task, entry.tasks)];
  const native = channelWorkOwnersNative(
    summaryOf(entry.task),
    entry.tasks.map((item) => summaryOf(item)),
  );
  record(
    `owners:${entry.name}`,
    same(actual, expected) &&
      same(expected, entry.expected) &&
      (entry.nativeExpected ? same(native, entry.expected) : native === undefined),
    native !== undefined,
  );
}

interface RequesterScenario {
  name: string;
  task: ChannelTask;
  tasks: ChannelTask[];
  reply: ChannelMessage | null;
  expected: { id: string; name: string } | null;
}

const requesterScenarios: RequesterScenario[] = [
  {
    name: "root-member",
    task: taskOf("leaf", "mid", "owner-leaf", "root"),
    tasks: chainCase(),
    reply: messageOf("member", "user-1", "Ana"),
    expected: { id: "user-1", name: "Ana" },
  },
  {
    name: "root-message-missing",
    task: taskOf("leaf", "mid", "owner-leaf", "root"),
    tasks: chainCase(),
    reply: null,
    expected: null,
  },
  {
    name: "root-missing",
    task: taskOf("leaf", "mid", "owner-leaf", "missing-root"),
    tasks: chainCase(),
    reply: messageOf("member", "user-1", "Ana"),
    expected: null,
  },
  {
    name: "root-agent-author",
    task: taskOf("leaf", "mid", "owner-leaf", "root"),
    tasks: chainCase(),
    reply: messageOf("agent", "agent-1", "Bot"),
    expected: null,
  },
];

for (const entry of requesterScenarios) {
  const runScenario = () => {
    const calls: string[] = [];
    const result = channelRequester(entry.task, entry.tasks, (messageId) => {
      calls.push(messageId);
      return entry.reply;
    });
    return { result, calls };
  };
  const expectedRun = runScenario();
  const actualRun = runScenario();
  record(`requester:${entry.name}`, same(actualRun, expectedRun) && same(actualRun.result, entry.expected), true);
}
const personFacade = requestPerson(messageOf("member", "user-1", "Ana"));
const personNative = requestPersonNative({ authorKind: "member", authorId: "user-1", authorName: "Ana" });
record("request-person:facade-native", same(personFacade, personNative) && personNative !== undefined, true);

interface DraftCaseInput {
  tool: string;
  instructions: string | null;
  instructionsLength: number | null;
  agentId: string | null;
  memberIds: string[];
  agentExists: boolean;
  agentName: string;
  memberCount: number;
  callerAgentId: string;
  workOwner: boolean;
}
const draftBase: DraftCaseInput = {
  tool: "channel_set_instructions",
  instructions: "Instrucciones con café 😀",
  instructionsLength: 26,
  agentId: null,
  memberIds: [],
  agentExists: false,
  agentName: "",
  memberCount: 0,
  callerAgentId: "agent-1",
  workOwner: false,
};
const draftLevel = () => ({ rank: 2, isNone: false });
const draftCases: readonly { readonly name: string; readonly input: DraftCaseInput; readonly decision: string }[] = [
  { name: "draft:instructions", input: draftBase, decision: "instructions" },
  {
    name: "draft:instructions-too-long",
    input: { ...draftBase, instructions: "x".repeat(2001), instructionsLength: 2001 },
    decision: "error",
  },
  {
    name: "draft:add",
    input: {
      ...draftBase,
      tool: "channel_add_member",
      instructions: null,
      instructionsLength: null,
      agentId: "agent-2",
      agentName: "Ada",
      agentExists: true,
      memberCount: 1,
    },
    decision: "add",
  },
  {
    name: "draft:add-existing",
    input: {
      ...draftBase,
      tool: "channel_add_member",
      instructions: null,
      instructionsLength: null,
      agentId: "agent-2",
      agentName: "Ada",
      agentExists: true,
      memberIds: ["agent-2"],
    },
    decision: "error",
  },
  {
    name: "draft:remove",
    input: {
      ...draftBase,
      tool: "channel_remove_member",
      instructions: null,
      instructionsLength: null,
      agentId: "agent-2",
      agentName: "Ada",
      agentExists: true,
      memberIds: ["agent-2"],
      memberCount: 2,
    },
    decision: "remove",
  },
  {
    name: "draft:remove-self",
    input: {
      ...draftBase,
      tool: "channel_remove_member",
      instructions: null,
      instructionsLength: null,
      agentId: "agent-1",
      agentName: "Lead",
      agentExists: true,
      memberIds: ["agent-1"],
      memberCount: 2,
    },
    decision: "error",
  },
];
for (const entry of draftCases) {
  const decision = channelDraftChangeNative(entry.input, draftLevel);
  record(entry.name, decision?.kind === entry.decision, decision !== undefined);
}

results.push({
  name: "service-helpers",
  pass:
    channelManagementOps.handoffSenderNative("member", "agent:a42") === "a42" &&
    channelManagementOps.handoffSenderNative("member", "agent:") === null &&
    channelManagementOps.handoffSenderNative("person", "agent:a42") === null &&
    channelManagementOps.handoffTaskIdNative(true, "task-9") === "task-9" &&
    channelManagementOps.handoffTaskIdNative(true, "") === null &&
    channelManagementOps.leadFailureKeyNative("rate_limit") === "error.backend.channelLeadBusy" &&
    channelManagementOps.leadFailureKeyNative("timeout") === "error.backend.channelLeadTimedOut" &&
    channelManagementOps.leadFailureKeyNative("unknown_code") === null &&
    channelManagementOps.routingErrorMatchNative({ isError: true, message: "T", timeoutText: "T", toolUseText: "U" })
      ?.timedOut === true &&
    channelManagementOps.channelNoteEligibleNative({
      hasTurnId: true,
      authorAssistant: true,
      itemCommentary: true,
      narration: true,
    }) === true,
  nativeUsed: true,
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
  throw new Error(`${report.failed} channel management case(s) differ. See ${join(outDir, "report.json")}`);
}
