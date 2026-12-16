import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ChannelMessage, ChannelTask } from "@openbot/contracts/ipc";
import {
  assignmentText,
  historyMessagePart,
  isMemberThinking,
  isTaskAnswer,
  sameRequest,
} from "../src/backend/channel-history";
import {
  assignmentTextNative,
  historyMessagePartNative,
  isMemberThinkingNative,
  isTaskAnswerNative,
} from "../src/backend/channel-history-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/channel-history-parity-e2e");

function libraryFile():
  | "openbot_channel_history.dll"
  | "libopenbot_channel_history.dylib"
  | "libopenbot_channel_history.so" {
  if (process.platform === "win32") return "openbot_channel_history.dll";
  if (process.platform === "darwin") return "libopenbot_channel_history.dylib";
  return "libopenbot_channel_history.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function task(overrides: Partial<ChannelTask> = {}): ChannelTask {
  return {
    id: "task-1",
    channelId: "channel-1",
    parentTaskId: null,
    rootTaskId: "task-1",
    ownerAgentId: "agent-1",
    requestMessageId: "msg-1",
    instruction: "Do it",
    attachmentDraftIds: [],
    expectedResult: "Done",
    sourceMessageIds: ["src-1"],
    dependencies: [],
    resources: [],
    state: "running",
    revision: 1,
    assignmentCount: 1,
    error: null,
    ...overrides,
  };
}

function channelMessage(overrides: Partial<ChannelMessage> = {}): ChannelMessage {
  return {
    id: "msg-1",
    channelId: "channel-1",
    sequence: 5,
    author: { kind: "agent", id: "agent-1", name: "Helper" },
    taskId: "task-1",
    superseded: false,
    message: {
      id: "msg-1",
      author: "assistant",
      text: "Answer text",
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "completed",
    },
    ...overrides,
  };
}

interface Observed {
  readonly same: boolean;
  readonly answer: boolean;
  readonly thinking: boolean;
  readonly part: ReturnType<typeof historyMessagePart>;
}

function observe(message: ChannelMessage, other: ChannelTask, offset: number): Observed {
  return {
    same: sameRequest(task(), other),
    answer: isTaskAnswer(message, "task-1"),
    thinking: isMemberThinking(message),
    part: historyMessagePart(message, offset),
  };
}

interface ParityCase {
  readonly name: string;
  readonly message: ChannelMessage;
  readonly other: ChannelTask;
  readonly offset: number;
}

function compare(entry: ParityCase): void {
  process.env.OPENBOT_CHANNEL_HISTORY_DISABLED = "1";
  const expected = observe(entry.message, entry.other, entry.offset);
  delete process.env.OPENBOT_CHANNEL_HISTORY_DISABLED;
  const native = observe(entry.message, entry.other, entry.offset);
  process.env.OPENBOT_CHANNEL_HISTORY_DISABLED = "1";
  const fallback = observe(entry.message, entry.other, entry.offset);
  delete process.env.OPENBOT_CHANNEL_HISTORY_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name: entry.name, pass });
}

function withInner(overrides: Partial<ChannelMessage["message"]>): Partial<ChannelMessage> {
  return { message: { ...channelMessage().message, ...overrides } };
}

const BASE = { other: task({ sourceMessageIds: ["src-1", "src-2"] }), offset: 0 } as const;

const CASES: readonly ParityCase[] = [
  { name: "answer-completed", message: channelMessage(), ...BASE },
  { name: "answer-result-prefix", message: channelMessage({ id: "channel-result-9" }), ...BASE },
  {
    name: "answer-commentary-blocked",
    message: channelMessage(withInner({ itemType: "commentary" })),
    ...BASE,
  },
  {
    name: "answer-blank-text",
    message: channelMessage(withInner({ text: "   " })),
    ...BASE,
  },
  {
    name: "answer-member-author",
    message: channelMessage({ author: { kind: "member", id: "user-1", name: "User" } }),
    ...BASE,
  },
  {
    name: "answer-task-mismatch",
    message: channelMessage({ taskId: "task-2" }),
    ...BASE,
  },
  {
    name: "answer-streaming",
    message: channelMessage(withInner({ status: "streaming" })),
    ...BASE,
  },
  { name: "same-no-overlap", message: channelMessage(), other: task({ sourceMessageIds: ["zz"] }), offset: 0 },
  { name: "same-empty", message: channelMessage(), other: task({ sourceMessageIds: [] }), offset: 0 },
  {
    name: "thinking-reasoning",
    message: channelMessage({ id: "turn:reasoning", ...withInner({ itemType: "commentary" }) }),
    ...BASE,
  },
  {
    name: "thinking-thought-numbered",
    message: channelMessage({ id: "turn:thought:12", ...withInner({ itemType: "commentary" }) }),
    ...BASE,
  },
  {
    name: "thinking-thought-word",
    message: channelMessage({ id: "turn:thought:abc", ...withInner({ itemType: "commentary" }) }),
    ...BASE,
  },
  {
    name: "thinking-wrong-author",
    message: channelMessage({ id: "turn:reasoning", ...withInner({ author: "user", itemType: "commentary" }) }),
    ...BASE,
  },
  {
    name: "thinking-wrong-item",
    message: channelMessage({ id: "turn:reasoning", ...withInner({ itemType: "agentMessage" }) }),
    ...BASE,
  },
  {
    name: "part-offset-mid",
    message: channelMessage(withInner({ text: "abcdefghij" })),
    other: BASE.other,
    offset: 4,
  },
  {
    name: "part-offset-beyond",
    message: channelMessage(withInner({ text: "abcdefghij" })),
    other: BASE.other,
    offset: 999,
  },
  {
    name: "part-long-first",
    message: channelMessage(withInner({ text: "a".repeat(17_000) })),
    other: BASE.other,
    offset: 0,
  },
  {
    name: "part-long-tail",
    message: channelMessage(withInner({ text: "a".repeat(17_000) })),
    other: BASE.other,
    offset: 16_000,
  },
  {
    name: "part-astral-offset",
    message: channelMessage(withInner({ text: "hi \u{1F680} there" })),
    other: BASE.other,
    offset: 3,
  },
  {
    name: "part-bmp-unicode",
    message: channelMessage(withInner({ text: "café résumé" })),
    other: BASE.other,
    offset: 5,
  },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_CHANNEL_HISTORY_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `channel history library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  const teammateOrigin = channelMessage({
    author: { kind: "member", id: "agent:agent-9", name: "Teammate" },
  });
  const assignmentCases: readonly {
    readonly name: string;
    readonly task: ChannelTask;
    readonly request: ChannelMessage | null;
    readonly origin: ChannelMessage | null;
  }[] = [
    { name: "assign-plain", task: task(), request: null, origin: null },
    {
      name: "assign-follow-up",
      task: task({ requestMessageId: "msg-9" }),
      request: channelMessage({
        id: "msg-9",
        author: { kind: "member", id: "user-1", name: "Uma" },
        ...withInner({ text: "Extra details" }),
      }),
      origin: null,
    },
    {
      name: "assign-follow-up-user-sender",
      task: task({ requestMessageId: "msg-9" }),
      request: channelMessage({
        id: "msg-9",
        author: { kind: "member", id: "user-1", name: "Uma" },
        ...withInner({ text: "More" }),
      }),
      origin: teammateOrigin,
    },
    {
      name: "assign-follow-up-named",
      task: task({ requestMessageId: "msg-9" }),
      request: channelMessage({
        id: "msg-9",
        author: { kind: "member", id: "agent:agent-2", name: "Bob" },
        ...withInner({ text: "Again" }),
      }),
      origin: teammateOrigin,
    },
    {
      name: "assign-reply-task",
      task: task({
        parentTaskId: "task-0",
        requestMessageId: "channel-reply-1",
        sourceMessageIds: ["channel-reply-1"],
      }),
      request: channelMessage({
        id: "channel-reply-1",
        author: { kind: "agent", id: "agent-3", name: "Cara" },
        ...withInner({ text: "Question?" }),
      }),
      origin: null,
    },
    {
      name: "assign-parent-task-mismatch",
      task: task({ parentTaskId: "task-0", requestMessageId: "msg-9" }),
      request: channelMessage({
        id: "msg-9",
        taskId: "task-other",
        author: { kind: "member", id: "user-1", name: "Uma" },
        ...withInner({ text: "Extra" }),
      }),
      origin: teammateOrigin,
    },
    {
      name: "assign-follow-up-blank",
      task: task({ requestMessageId: "msg-9" }),
      request: channelMessage({
        id: "msg-9",
        author: { kind: "member", id: "user-1", name: "Uma" },
        ...withInner({ text: "   " }),
      }),
      origin: null,
    },
    {
      name: "assign-feff-text",
      task: task({ requestMessageId: "msg-9" }),
      request: channelMessage({
        id: "msg-9",
        author: { kind: "member", id: "user-1", name: "Uma" },
        ...withInner({ text: "\uFEFFhello" }),
      }),
      origin: null,
    },
  ];
  for (const entry of assignmentCases) {
    process.env.OPENBOT_CHANNEL_HISTORY_DISABLED = "1";
    const expectedAssign = assignmentText(entry.task, entry.request, entry.origin);
    delete process.env.OPENBOT_CHANNEL_HISTORY_DISABLED;
    const nativeAssign = assignmentText(entry.task, entry.request, entry.origin);
    process.env.OPENBOT_CHANNEL_HISTORY_DISABLED = "1";
    const fallbackAssign = assignmentText(entry.task, entry.request, entry.origin);
    delete process.env.OPENBOT_CHANNEL_HISTORY_DISABLED;
    results.push({
      name: entry.name,
      pass: expectedAssign === nativeAssign && expectedAssign === fallbackAssign,
    });
  }

  assert.equal(isTaskAnswerNative(channelMessage(), "task-1"), true, "native task answer fixture");
  assert.equal(isTaskAnswer(channelMessage(), "task-1"), true);
  const blank = channelMessage(withInner({ text: "\uFEFF \n" }));
  assert.equal(isTaskAnswerNative(blank, "task-1"), false);
  assert.deepEqual(assignmentTextNative(task(), blank, null, false), { kind: "text", text: "Do it" });
  const thought = channelMessage({ id: "café🌎:thought:12", ...withInner({ itemType: "commentary" }) });
  assert.equal(isMemberThinkingNative(thought), true);
  const emoji = channelMessage(withInner({ text: "A🌎é🚀Z" }));
  assert.deepEqual(historyMessagePartNative(emoji, 1, 3), {
    messageId: emoji.id,
    sequence: emoji.sequence,
    author: emoji.author,
    offset: 1,
    nextOffset: 4,
    totalCharacters: 5,
    text: "🌎é🚀",
  });

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
