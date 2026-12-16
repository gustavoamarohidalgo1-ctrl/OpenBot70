import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  AgentTask,
  AttachmentSummary,
  ChannelMessage,
  ChannelTask,
  ConversationMessage,
  ConversationMessageSender,
} from "@openbot/contracts/ipc";
import {
  ATTENTION_QUEUE_SUMMARY_LIMIT,
  ATTENTION_QUEUE_TITLE_LIMIT,
  type AttentionQueueItem,
  type AttentionQueueKind,
} from "@openbot/contracts/team-protocol/attention-queue-v1";
import {
  type AttentionQueueSources,
  approvalText,
  picture,
  promptText,
  replyPictures,
  threadItem,
} from "../src/backend/agent/attention-queue";
import { operations as attentionNative, clipTextNative } from "../src/backend/agent/attention-queue-native";
import {
  changesModelContent,
  channelBrowserRule,
  cutInstruction,
  newest,
  render,
} from "../src/backend/channel-history";
import { operations as channelHistoryOps } from "../src/backend/channel-history-native";
import { CHANNEL_REPLY_ID_PREFIX } from "../src/backend/channel-replies";

const HISTORY_TASK_CHARACTERS = 2_000;
function cutText(text: string): string {
  const native = channelHistoryOps.cutTextNative(text, HISTORY_TASK_CHARACTERS);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
}
function cutTask(task: ChannelTask): ChannelTask {
  const native = channelHistoryOps.cutTaskNative.document<ChannelTask>("object", task, HISTORY_TASK_CHARACTERS);
  if (native !== undefined) return native;
  return { ...task, instruction: cutText(task.instruction), expectedResult: cutText(task.expectedResult) };
}
function historyMessage(input: ChannelMessage): ChannelMessage & { answeredBy?: ConversationMessageSender } {
  const native = channelHistoryOps.historyMessageNative.document<
    ChannelMessage & { answeredBy?: ConversationMessageSender }
  >("object", input);

  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function clip(text: string, limit: number): string {
  const native = clipTextNative(text, limit);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

type AgentContext = {
  mainThreadId: string;
  tasks: readonly { id: string; threadId: string; updatedAt: string }[];
};
function waitItem(
  context: AgentContext | undefined,
  wait: { id: string; kind: AttentionQueueKind; agentId: string; threadId: string; title: string; summary: string },
): AttentionQueueItem {
  const task =
    wait.threadId === context?.mainThreadId
      ? undefined
      : context?.tasks.find((entry) => entry.threadId === wait.threadId);
  const native = attentionNative.waitItemNative.document<AttentionQueueItem>("object", {
    wait,
    taskId: task?.id ?? null,
    updatedAt: task?.updatedAt ?? null,
    titleText: clip(wait.title, ATTENTION_QUEUE_TITLE_LIMIT),
    summaryText: clip(wait.summary, ATTENTION_QUEUE_SUMMARY_LIMIT),
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function answeredTurn(entry: ChannelMessage): string | null {
  const native = channelHistoryOps.answeredTurnNative(entry, CHANNEL_REPLY_ID_PREFIX);
  if (native !== undefined) return native;
  return "";
}
function parts(text: string, size: number): string[] {
  const native = channelHistoryOps.channelPartsNative.document<string[]>("array", text, size);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "channel-attention-helpers-native-e2e");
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

const message: ChannelMessage = {
  id: "m1",
  channelId: "ch1",
  sequence: 3,
  author: { kind: "agent", id: "agent:a", name: "Ada" },
  taskId: "task-1",
  superseded: false,
  message: {
    id: "m1",
    author: "assistant",
    text: "hello channel",
    createdAt: "2026-01-01T00:00:00.000Z",
    status: "completed",
    itemType: "agent_message",
    source: "agent",
    replyToMessageId: null,
    attachments: [],
    turnId: "turn-1",
  },
};
const secondMessage: ChannelMessage = {
  ...message,
  id: "m2",
  sequence: 4,
  message: { ...message.message, id: "m2", text: "second" },
};
const messages = [message, secondMessage];

push(results, "render", channelHistoryOps.renderChannelMessagesNative(messages), render(messages));
push(
  results,
  "changes-content",
  channelHistoryOps.changesModelContentNative(message, {
    ...message,
    message: { ...message.message, text: "changed" },
  }),
  changesModelContent(message, { ...message, message: { ...message.message, text: "changed" } }),
);
push(
  results,
  "newest",
  parsed(channelHistoryOps.newestChannelMessagesNative({ messages, limit: 10 })),
  newest(messages, 10),
);
push(
  results,
  "answered-turn",
  channelHistoryOps.answeredTurnNative(message, CHANNEL_REPLY_ID_PREFIX),
  answeredTurn(message),
);
push(
  results,
  "browser-rule",
  channelHistoryOps.channelBrowserRuleNative("agent-b", "agent-a"),
  channelBrowserRule({ browser: { kind: "member", agentId: "agent-b" } }, "agent-a"),
);
push(results, "history-message", parsed(channelHistoryOps.historyMessageNative(message)), historyMessage(message));

const longInstruction = "x".repeat(30000);
push(
  results,
  "cut-instruction",
  channelHistoryOps.cutInstructionNative({
    instruction: longInstruction,
    holderId: "m1",
    holderText: `prefix ${longInstruction} suffix`,
    chars: 24000,
  }),
  cutInstruction(longInstruction, {
    ...message,
    message: { ...message.message, text: `prefix ${longInstruction} suffix` },
  }),
);
push(results, "cut-text", channelHistoryOps.cutTextNative("y".repeat(3000), 2000), cutText("y".repeat(3000)));
push(
  results,
  "cut-task",
  parsed(
    channelHistoryOps.cutTaskNative(
      {
        id: "t1",
        channelId: "ch1",
        parentTaskId: null,
        rootTaskId: "t1",
        ownerAgentId: null,
        requestMessageId: "m1",
        instruction: "z".repeat(3000),
        attachmentDraftIds: [],
        expectedResult: "short",
        sourceMessageIds: [],
        dependencies: [],
        resources: [],
        state: "queued",
        revision: 1,
        assignmentCount: 0,
        error: null,
      },
      2000,
    ),
  ),
  cutTask({
    id: "t1",
    channelId: "ch1",
    parentTaskId: null,
    rootTaskId: "t1",
    ownerAgentId: null,
    requestMessageId: "m1",
    instruction: "z".repeat(3000),
    attachmentDraftIds: [],
    expectedResult: "short",
    sourceMessageIds: [],
    dependencies: [],
    resources: [],
    state: "queued",
    revision: 1,
    assignmentCount: 0,
    error: null,
  }),
);
push(results, "channel-parts", parsed(channelHistoryOps.channelPartsNative("abcdefghij", 4)), parts("abcdefghij", 4));

const attachment: AttachmentSummary = {
  id: "att-1",
  name: "photo.png",
  size: 100,
  mimeType: "image/png",
  width: 800,
  height: 600,
  kind: "image",
  previewKind: "image",
  previewUrl: "https://example.com/photo.png",
};
push(results, "picture", parsed(attentionNative.pictureNative(attachment)), picture(attachment));
push(
  results,
  "reply-pictures",
  parsed(
    attentionNative.replyPicturesNative({
      own: [attachment],
      generated: [attachment, { ...attachment, id: "att-2" }],
      limit: 4,
    }),
  ),
  replyPictures(
    {
      agents: [],
      tasks: () => [],
      pending: { prompts: [], approvals: [], takeovers: [] },
      unread: () => false,
      latestReply: () => null,
      turnAttachments: () => [
        {
          id: "gen-1",
          author: "agent",
          text: "",
          createdAt: "2026-01-01T00:00:00.000Z",
          status: "completed",
          attachments: [attachment, { ...attachment, id: "att-2" }],
        },
      ],
    },
    "agent-a",
    "thread-1",
    {
      id: "reply-9",
      author: "agent",
      text: "hi",
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "completed",
      attachments: [attachment],
      turnId: "turn-1",
    },
  ),
);
push(
  results,
  "prompt-text",
  parsed(
    attentionNative.promptTextNative({
      questions: [{ header: "  Choose  ", question: "Which one?", detail: "details" }],
    }),
  ),
  promptText({
    requestId: 1,
    agentId: "agent-a",
    threadId: "thread-1",
    turnId: "turn-1",
    questions: [
      { id: "q1", header: "  Choose  ", question: "Which one?", detail: "details", isSecret: false, options: null },
    ],
  }),
);
push(
  results,
  "approval-text",
  parsed(attentionNative.approvalTextNative({ command: "  rm -rf build  ", reason: "cleanup", cwd: "/work" })),
  approvalText({
    requestId: 1,
    agentId: "agent-a",
    threadId: "thread-1",
    turnId: "turn-1",
    kind: "command",
    command: "  rm -rf build  ",
    cwd: "/work",
    reason: "cleanup",
    grantRoot: null,
    permissions: null,
  }),
);

const taskForItem: AgentTask = {
  id: "task-1",
  agentId: "agent-a",
  threadId: "thread-1",
  origin: "user",
  title: "A task",
  state: "idle",
  outcome: null,
  hold: null,
  activeTurnId: null,
  progress: "working",
  error: null,
  queuedMessages: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T01:00:00.000Z",
  closedAt: null,
};
const replyForItem: ConversationMessage = {
  id: "reply-1",
  author: "agent",
  text: "bold answer",
  createdAt: "2026-01-01T01:00:00.000Z",
  status: "completed",
};
const itemSources: AttentionQueueSources = {
  agents: [],
  tasks: () => [],
  pending: { prompts: [], approvals: [], takeovers: [] },
  unread: () => false,
  latestReply: () => replyForItem,
  turnAttachments: () => [],
};
push(
  results,
  "thread-item",
  attentionNative.threadItemNative.document<AttentionQueueItem>("object", {
    task: taskForItem,
    reply: replyForItem,
    replyText: "bold answer",
    errorText: "",
    progressText: "working",
    titleText: "A task",
    pictures: [],
  }),
  threadItem(itemSources, taskForItem),
);

const wait: {
  id: string;
  kind: "question";
  agentId: string;
  threadId: string;
  title: string;
  summary: string;
} = {
  id: "wait-1",
  kind: "question",
  agentId: "agent-a",
  threadId: "thread-9",
  title: "Question?",
  summary: "Details",
};
push(
  results,
  "wait-item",
  parsed(
    attentionNative.waitItemNative({
      wait,
      taskId: "task-9",
      updatedAt: "2026-01-01T02:00:00.000Z",
      titleText: "Question?",
      summaryText: "Details",
    }),
  ),
  waitItem(
    {
      mainThreadId: "main-1",
      tasks: [
        {
          ...taskForItem,
          id: "task-9",
          threadId: "thread-9",
          updatedAt: "2026-01-01T02:00:00.000Z",
        },
      ],
    },
    wait,
  ),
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
  throw new Error(`${report.failed} channel/attention helper case(s) differ. See ${join(outDir, "report.json")}`);
}
