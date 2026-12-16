import type {
  ClaudeMarkerOp,
  CompletionStatus,
  DeliveryFields,
  MailboxCopyFields,
} from "./conversation-merge-native-types";

export type {
  ClaudeMarkerOp,
  CompletionStatus,
  DeliveryFields,
  MailboxCopyFields,
  ResolvedTeammate,
  ResolvedThreadItem,
} from "./conversation-merge-native-types";

import * as n0 from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeDocument, nativeLibrary, requireNative } from "./native-request";

export const MAX_MESSAGES = 10_000;
const callNative = nativeLibrary("conversation-merge");

export function exoticResolution(messages: readonly n0.ConversationMessage[]): boolean {
  return requireNative(callNative.select("boolean", { op: "exoticResolution", messages }));
}

export function runMergeRequest(input: DynamicRecord): n0.ConversationMessage[] | null {
  const messages = callNative.select("array", input, "messages");
  if (!messages) return null;
  const validated = messages.filter(n0.isConversationMessage);
  return validated.length === messages.length ? validated : null;
}

export function mergeResult<T>(read: () => T | undefined): T | null {
  if (process.env.OPENBOT_CONVERSATION_MERGE_DISABLED === "1") return null;
  try {
    return read() ?? null;
  } catch {
    return null;
  }
}

export const claudeMarkerNative = (op: ClaudeMarkerOp, text: string): boolean | null =>
  mergeResult(() => callNative.select("boolean", { op, text }));

export const normalizeCompletionStatusNative = (status: string): CompletionStatus | null =>
  mergeResult(() => callNative.decode("conversationCompletionStatus", { op: "normalizeCompletionStatus", status }));

export const isMailboxMessageCopyNative = (fields: MailboxCopyFields): boolean | null =>
  mergeResult(() => callNative.select("boolean", { op: "isMailboxMessageCopy", ...fields }));

export const promptMessageNative = (
  delivery: DeliveryFields | null,
  row: { readonly id: string; readonly turnId?: string; readonly text: string; readonly createdAt: string },
): n0.ConversationMessage | null =>
  mergeResult(() => {
    const raw = callNative.select("text", { op: "promptMessageDocument", delivery, row }, "json");
    return raw === undefined ? undefined : nativeDocument<n0.ConversationMessage>("object", raw);
  });

export const threadTurnBaseTimeNative = (
  deliveryMs: number | null,
  startedAtMs: number | null,
  nowMs: number,
): number | null =>
  mergeResult(() => callNative.select("finite", { op: "threadTurnBaseTime", deliveryMs, startedAtMs, nowMs }));

export const newAssistantMessageNative = (id: string, turnId: string, nowIso: string): n0.ConversationMessage | null =>
  mergeResult(() => {
    const raw = callNative.select("text", { op: "newAssistantMessageDocument", id, turnId, nowIso }, "json");
    return raw === undefined ? undefined : nativeDocument<n0.ConversationMessage>("object", raw);
  });

export const incomingAgentExchangeNative = (
  delivery: n0.QueueDelivery,
  senderAgentId: string,
  senderTaskId: string | undefined,
): n0.AgentExchangeSummary | null =>
  mergeResult(() => {
    const raw = callNative.select(
      "text",
      {
        op: "incomingAgentExchangeDocument",
        messageId: delivery.messageId,
        recipientAgentId: delivery.recipientAgentId,
        replyToMessageId: delivery.replyToMessageId ?? null,
        expectsReply: delivery.expectsReply ?? null,
        senderAgentId,
        senderTaskIdPresent: senderTaskId !== undefined,
        senderTaskId: senderTaskId ?? null,
      },
      "json",
    );
    return raw === undefined ? undefined : nativeDocument<n0.AgentExchangeSummary>("object", raw);
  });
