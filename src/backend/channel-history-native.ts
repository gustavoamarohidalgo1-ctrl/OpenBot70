import type { AssignmentTextNative, HistoryMessagePartNative } from "./channel-history-native-types";

export type { AssignmentTextNative, HistoryMessagePartNative } from "./channel-history-native-types";

import type { Channel, ChannelMessage, ChannelTask } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { nonnegativeIntegers, stringArray } from "./native-guards";
import { createNativeRequest, nativeAdapter } from "./native-request";

const callNative = nativeAdapter("channel-history");
const callLarge = createNativeRequest("openbot_channel_history", "utf8_growing");
export const operations = callNative.exports;

export interface PacketPartsNative {
  readonly assignmentCharacters: number;
  readonly memoryCharacters: number;
  readonly summaryCharacters: number;
  readonly referencedCharacters: number;
  readonly transcriptCharacters: number;
  readonly transcriptMessages: number;
  readonly omittedMessages: number;
  readonly otherCharacters: number;
}

export interface PreparePacketsNativeResult {
  readonly text: string;
  readonly delta: string | null;
  readonly packetParts: PacketPartsNative;
  readonly deltaParts: PacketPartsNative | null;
  readonly channelFacts: string;
  readonly channelMemories: string;
}

export interface PreparePacketsNativeInput {
  readonly channel: Channel;
  readonly agent: { readonly id: string; readonly provider: string };
  readonly task: ChannelTask;
  readonly assignmentBase: string;
  readonly holderId: string | null;
  readonly replyToMessageId: string | null;
  readonly sourceMessages: readonly ChannelMessage[];
  readonly recent: readonly ChannelMessage[];
  readonly references: readonly ChannelMessage[];
  readonly peers: readonly string[];
  readonly resumed: boolean;
  readonly transcriptLimit: number;
  readonly repeatedCharacters: number;
  readonly summary: { readonly throughSequence: number; readonly text: string };
  readonly memories: readonly { readonly id: string; readonly text: string }[];
  readonly dependencyTasks: readonly ChannelTask[];
  readonly stoppedTasks: readonly ChannelTask[];
  readonly delivered: {
    readonly throughSequence: number;
    readonly channelFacts: string | null;
    readonly channelMemories: string | null;
  } | null;
  readonly browserRule: string | null;
  readonly leadInitial: string;
  readonly leadUpdate: string;
  readonly voiceRule: string;
  readonly languageRule: string;
  readonly replyLimit: number;
}

function integerField(record: DynamicRecord, field: string): number | undefined {
  const value = record[field];
  return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;
}

function packetPartsNative(value: unknown): PacketPartsNative | undefined {
  if (!isDynamicRecord(value)) return undefined;
  const assignmentCharacters = integerField(value, "assignmentCharacters");
  const memoryCharacters = integerField(value, "memoryCharacters");
  const summaryCharacters = integerField(value, "summaryCharacters");
  const referencedCharacters = integerField(value, "referencedCharacters");
  const transcriptCharacters = integerField(value, "transcriptCharacters");
  const transcriptMessages = integerField(value, "transcriptMessages");
  const omittedMessages = integerField(value, "omittedMessages");
  const otherCharacters = integerField(value, "otherCharacters");
  if (
    assignmentCharacters === undefined ||
    memoryCharacters === undefined ||
    summaryCharacters === undefined ||
    referencedCharacters === undefined ||
    transcriptCharacters === undefined ||
    transcriptMessages === undefined ||
    omittedMessages === undefined ||
    otherCharacters === undefined
  )
    return undefined;
  return {
    assignmentCharacters,
    memoryCharacters,
    summaryCharacters,
    referencedCharacters,
    transcriptCharacters,
    transcriptMessages,
    omittedMessages,
    otherCharacters,
  };
}

export function preparePacketsNative(input: PreparePacketsNativeInput): PreparePacketsNativeResult | undefined {
  const result = callLarge({ op: "preparePackets", ...input });
  if (!result) return undefined;
  const packetParts = packetPartsNative(result.packetParts);
  const deltaParts = result.deltaParts === null ? null : packetPartsNative(result.deltaParts);
  const delta = result.delta === null ? null : typeof result.delta === "string" ? result.delta : undefined;
  if (
    typeof result.text !== "string" ||
    delta === undefined ||
    !packetParts ||
    deltaParts === undefined ||
    typeof result.channelFacts !== "string" ||
    typeof result.channelMemories !== "string"
  )
    return undefined;
  return {
    text: result.text,
    delta,
    packetParts,
    deltaParts,
    channelFacts: result.channelFacts,
    channelMemories: result.channelMemories,
  };
}

function selectedRows<T extends ChannelMessage | ChannelTask>(rows: readonly T[], value: unknown) {
  const indices = nonnegativeIntegers(value);
  if (!indices) return undefined;
  const selected: T[] = [];
  for (const index of indices) {
    const row = rows[index];
    if (!row) return undefined;
    selected.push(row);
  }
  return selected;
}

export function taskSourcesNative(task: ChannelTask, rows: readonly ChannelMessage[]) {
  const result = callLarge({
    op: "taskSources",
    requestId: task.requestMessageId,
    originId: task.sourceMessageIds[0] ?? null,
    rows: rows.map(({ id, sequence }) => ({ id, sequence })),
  });
  const sourceMessages = selectedRows(rows, result?.order);
  if (!result || !sourceMessages || sourceMessages.length !== rows.length) return undefined;
  const row = (index: unknown) => (typeof index === "number" && Number.isSafeInteger(index) ? rows[index] : undefined);
  const request = row(result.request);
  const origin = row(result.origin);
  if ((!request && result.request !== null) || (!origin && result.origin !== null)) return undefined;
  return { request, origin, sourceMessages };
}

export function conversationRowsNative(
  candidates: readonly ChannelMessage[],
  reset: number,
  settingIds: readonly string[],
  prefix: string,
  answerFor?: string,
) {
  const result = callLarge({ op: "conversationRows", candidates, reset, settingIds, prefix, answerFor });
  const visible = selectedRows(candidates, result?.visible);
  const turns = stringArray(result?.turns);
  return visible && turns ? { visible, turns } : undefined;
}

export function resolveCommentaryNative(
  visible: readonly ChannelMessage[],
  mentions: readonly ChannelMessage[],
  prefix: string,
) {
  const messages = visible.map(({ message: { itemType, turnId } }) => ({ itemType, turnId }));
  const result = callLarge({ op: "resolveCommentary", messages, mentions, prefix });
  return selectedRows(visible, result?.visible);
}

export function summaryBatchNative(recent: readonly ChannelMessage[], limit: number, budget: number) {
  const batch = callNative({ op: "summaryBatch", recent, limit, budget });
  if (
    !batch ||
    typeof batch.needed !== "boolean" ||
    typeof batch.oversized !== "boolean" ||
    typeof batch.count !== "number" ||
    !Number.isSafeInteger(batch.count) ||
    batch.count < 0 ||
    batch.count > Math.max(0, recent.length - 1)
  )
    return undefined;
  return { needed: batch.needed, oversized: batch.oversized, messages: recent.slice(0, batch.count) };
}

export function taskGroupNative(task: ChannelTask, tasks: readonly ChannelTask[]) {
  const group = callNative({
    op: "taskGroup",
    task: {
      id: task.id,
      parentTaskId: task.parentTaskId,
      dependencies: task.dependencies,
      sourceMessageIds: task.sourceMessageIds,
    },
    tasks: tasks.map(({ id, parentTaskId, sourceMessageIds }) => ({ id, parentTaskId, sourceMessageIds })),
  });
  const siblings = selectedRows(tasks, group?.siblings);
  const dependencies = selectedRows(tasks, group?.dependencies);
  return siblings && dependencies ? { siblings, dependencies } : undefined;
}

export function contextWindowNative(input: {
  recent: readonly ChannelMessage[];
  sourceMessages: readonly ChannelMessage[];
  sources: ReadonlySet<string>;
  siblings: readonly ChannelTask[];
  tasks: readonly ChannelTask[];
  originSequence: number;
  previousSequence: number;
}) {
  const result = callNative({
    op: "contextWindow",
    recent: input.recent,
    sourceMessages: input.sourceMessages,
    sources: [...input.sources],
    siblings: input.siblings.map((task) => task.id),
    tasks: input.tasks.map(({ id, rootTaskId, state }) => ({ id, rootTaskId, state })),
    originSequence: input.originSequence,
    previousSequence: input.previousSequence,
  });
  const throughSequence = result?.throughSequence;
  if (typeof throughSequence !== "number" || !Number.isSafeInteger(throughSequence)) return undefined;
  const recent = selectedRows(input.recent, result?.visible);
  const references = selectedRows(input.sourceMessages, result?.references);
  const stopped = selectedRows(input.tasks, result?.stopped);
  return recent && references && stopped ? { throughSequence, recent, references, stopped } : undefined;
}

export function transcriptNative(input: {
  recent: readonly ChannelMessage[];
  references: readonly ChannelMessage[];
  agentId: string;
  seen: number | null;
  limit: number;
}) {
  const result = callNative({ op: "transcript", ...input });
  const kept = selectedRows(input.recent, result?.kept);
  const omitted = selectedRows(input.recent, result?.omitted);
  const referenced = selectedRows(input.references, result?.referenced);
  return kept && omitted && referenced ? { kept, omitted, referenced } : undefined;
}

export const sameRequestNative = (task: ChannelTask, other: ChannelTask) =>
  callNative.api.sameRequest(task.sourceMessageIds, other.sourceMessageIds);
export function isTaskAnswerNative(message: ChannelMessage, taskId: string): boolean | undefined {
  const text = message.message.text;
  if (typeof text !== "string") return undefined;
  return callNative.select(
    "boolean",
    {
      op: "taskAnswer",
      authorKind: message.author.kind,
      taskId: message.taskId ?? null,
      wantedTaskId: taskId,
      text,
      id: message.id,
      status: message.message.status ?? null,
      itemType: message.message.itemType ?? null,
    },
    "answer",
  );
}
export function isMemberThinkingNative(message: ChannelMessage): boolean | undefined {
  return callNative.api.memberThinking(message.message.author, message.message.itemType ?? null, message.id);
}
export function historyMessagePartNative(
  message: ChannelMessage,
  offset: number,
  limit: number,
): HistoryMessagePartNative | undefined {
  const text = message.message.text;
  if (typeof text !== "string") return undefined;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 0) return undefined;
  const result = callNative.decode("historyMessagePartNative", { op: "messagePart", text, offset, limit });
  if (
    !result ||
    (result.nextOffset !== null && !Number.isSafeInteger(result.nextOffset)) ||
    !Number.isSafeInteger(result.totalCharacters)
  )
    return undefined;
  return { messageId: message.id, sequence: message.sequence, author: message.author, offset, ...result };
}
export function assignmentTextNative(
  task: ChannelTask,
  request: ChannelMessage | null | undefined,
  origin: ChannelMessage | null | undefined,
  isReply: boolean,
): AssignmentTextNative | undefined {
  const requestText = request?.message.text;
  return callNative.decode("assignmentTextNative", {
    op: "assignmentText",
    instruction: task.instruction,
    taskId: task.id,
    parentTaskId: task.parentTaskId ?? null,
    requestMessageId: task.requestMessageId,
    sourceIds: task.sourceMessageIds,
    isReply,
    origin:
      origin === null || origin === undefined
        ? null
        : { kind: origin.author.kind, id: origin.author.id, name: origin.author.name },
    requestAuthor:
      request === null || request === undefined
        ? null
        : { kind: request.author.kind, id: request.author.id, name: request.author.name },
    requestId: request?.id ?? null,
    requestTaskId: request?.taskId ?? null,
    requestText: requestText ?? null,
  });
}
