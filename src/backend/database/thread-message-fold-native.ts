import { type ConversationMessage, type ConversationSnapshot, isConversationMessage } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { finiteNumbers } from "../native-guards";
import { nativeAdapter } from "../native-request";
import { objectValue } from "./database-rows";
import { currentConversationMessage } from "./legacy-conversation-message";
import type { ThreadEventBranch, ThreadEventMessages } from "./thread-message-fold";

const callNative = nativeAdapter("database/thread-message-fold");

export const { applyFoldNative } = callNative.api;

export function applyMergedFoldNative(
  branch: ThreadEventBranch,
  latest: ConversationSnapshot | null,
  event: ThreadEventMessages,
): { latest: ConversationSnapshot | null; applied: boolean } | undefined {
  const result = callNative.select("record", { op: "applyMergedFoldEvent", branch, latest, event }, "value");
  if (!result) return undefined;
  const plan: { latest: ConversationSnapshot | null; applied: boolean } = JSON.parse(JSON.stringify(result));
  if (plan.latest !== null && !plan.latest.messages.every(isConversationMessage)) return undefined;
  return plan;
}

export function threadMessageFoldBranchNative(
  hasLatest: boolean,
  event: ThreadEventMessages,
): ThreadEventBranch | undefined {
  if (!finiteNumbers(event)) return undefined;
  return callNative.decode("threadMessageFoldBranchNative", { op: "branchEvent", hasLatest, event });
}

export function mergeReplayedLiveMessageNative(
  existing: ConversationMessage,
  updated: ConversationMessage,
): ConversationMessage | undefined {
  if (!finiteNumbers(existing) || !finiteNumbers(updated)) return undefined;
  const message = callNative.select("record", { op: "mergeLive", existing, updated }, "message");
  return isConversationMessage(message) ? message : undefined;
}

export function conversationSnapshotValueNative(value: DynamicRecord | null): ConversationSnapshot | null | undefined {
  if (value === null) return null;
  if (!finiteNumbers(value)) return undefined;
  const rawMessages = value.messages;
  const messages = Array.isArray(rawMessages) ? rawMessages.map(currentConversationMessage) : [];
  const snapshot = callNative.decode("conversationSnapshotValueNative", { op: "snapshotValueRecord", value, messages });
  if (!snapshot) return snapshot;
  return JSON.parse(JSON.stringify(snapshot));
}

export function threadEventMessagesNative(record: DynamicRecord | null): ThreadEventMessages | undefined {
  if (record !== null && !finiteNumbers(record)) return undefined;
  const snapshot = conversationSnapshotValueNative(objectValue(record?.snapshot));
  if (snapshot === undefined) return undefined;
  const changedEntries = Array.isArray(record?.changedMessages)
    ? record.changedMessages.map(currentConversationMessage)
    : [];
  const result = callNative.decode("threadEventMessagesNative", {
    op: "assembleEventFromRecord",
    record,
    snapshot,
    appendedMessage: currentConversationMessage(record?.appendedMessage),
    streamedMessage: currentConversationMessage(record?.streamedMessage),
    importedMessage: currentConversationMessage(record?.importedMessage),
    changedEntries,
  });
  if (!result) return undefined;
  const value: ThreadEventMessages = JSON.parse(JSON.stringify(result));
  if ("activeTurnId" in value) return value;
  return Object.assign(value, { activeTurnId: undefined });
}
