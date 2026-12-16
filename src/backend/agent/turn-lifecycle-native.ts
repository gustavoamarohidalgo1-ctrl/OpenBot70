import type { ConversationMessage } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { DeliveryContext, UsageLimitContinuation } from "../mailbox-store";
import { hasLoneSurrogate } from "../native-guards";
import type { ThreadItemSnapshotFields } from "./turn-lifecycle-native-types";
import type { RunningTurn } from "./turn-lifecycle-types";

export type {
  FailedTurnDeliveryFields,
  ModelAtCapacityFields,
  NoResultNoteFields,
  ThreadItemSnapshotFields,
  TurnMessageFields,
} from "./turn-lifecycle-native-types";

import { type NativeRecord, nativeInlineAdapter } from "../native-request";

const callNative = nativeInlineAdapter("agent/turn-lifecycle", "openbot_native_turn_lifecycle_v1");
export const operations = callNative.exports;
export const keepsNarrationNative = (fields: ThreadItemSnapshotFields & NativeRecord<"KeepsNarrationInputPart2">) =>
  callNative.select("boolean", { op: "keepsNarration", ...fields });
export const channelNoteStepNative = (
  fields: ThreadItemSnapshotFields & NativeRecord<"ChannelNoteStepInputPart2">,
): "result" | "other" | null | undefined =>
  callNative.decode("channelNoteStepNative", { op: "channelNoteStep", ...fields });
export const isUserReactionCallNative = (fields: ThreadItemSnapshotFields & { readonly hasThreadItem: boolean }) =>
  callNative.select("boolean", { op: "isUserReactionCall", ...fields });
export const turnMessageFieldsNative = (message: unknown): string | undefined =>
  JSON.stringify(callNative.api.turnMessageFields(message));
export const startedTaskReportsNative = (entries: readonly unknown[]): string | undefined =>
  JSON.stringify(callNative.api.startedTaskReports(entries));
export const turnLifecycleRaw = (input: Record<string, unknown>) => callNative(input);
export const keepBoundedNative = (
  entries: readonly (readonly [string, unknown])[],
  key: string,
  value: unknown,
  limit: number,
): string | undefined => JSON.stringify(callNative.api.keepBounded(entries, key, value, limit));

function workText(text: string) {
  return hasLoneSurrogate(text) ? Array.from({ length: text.length }, (_, index) => text.charCodeAt(index)) : text;
}

export function recoveryReportsNative(
  messages: readonly Pick<ConversationMessage, "id" | "subagents">[],
  running: Pick<RunningTurn, "reports" | "continues" | "taskReports">,
): { origin: string; lines: string[] }[] | undefined {
  const result = callNative({
    op: "recoveryReports",
    messages: messages.map(({ id, subagents }) => ({
      id,
      subagents: subagents?.map((agent) => ({
        id: agent.id,
        title: workText(agent.title),
        status: agent.status,
        error: agent.error === null ? null : workText(agent.error),
        steps: agent.steps.map(({ kind, text }) => ({ kind, text: workText(text) })),
      })),
    })),
    reports: [...running.reports],
    continues: running.continues,
    taskReports: [...running.taskReports].map(([origin, lines]) => [origin, lines.map(workText)]),
  });
  return typeof result?.json === "string" ? JSON.parse(result.json).reports : undefined;
}

export function backgroundRecoveryNative(
  turnId: string,
  groups: readonly {
    origin: string;
    lines: readonly string[];
    turns: readonly string[];
    requests: readonly DeliveryContext[];
  }[],
) {
  const contexts = groups.flatMap(({ requests }) => requests);
  const result = callNative({
    op: "backgroundRecovery",
    turnId,
    groups: groups.map(({ origin, lines, turns, requests }) => ({
      origin,
      turns,
      lines: lines.map(workText),
      requests: requests.map(({ delivery, channelId }) => ({
        id: delivery.id,
        turnId: delivery.turnId,
        senderKind: delivery.sender.kind,
        channel: channelId !== undefined,
      })),
    })),
  });
  const parsed = typeof result?.json === "string" ? JSON.parse(result.json) : undefined;
  if (!Array.isArray(parsed?.entries)) return undefined;
  const deliveries: DeliveryContext[] = [];
  const continuations = new Map<string, UsageLimitContinuation>();
  for (const entry of parsed.entries) {
    if (
      !isDynamicRecord(entry) ||
      typeof entry.index !== "number" ||
      !Number.isSafeInteger(entry.index) ||
      !isString(entry.turnId) ||
      !Array.isArray(entry.previousTurnIds) ||
      !isString(entry.workSteps)
    )
      return undefined;
    const context = contexts[entry.index];
    if (!context || continuations.has(context.delivery.id)) return undefined;
    const continuation: UsageLimitContinuation = {
      turnId: entry.turnId,
      previousTurnIds: entry.previousTurnIds,
      workSteps: entry.workSteps,
    };
    if (entry.recapSent === true) continuation.recapSent = true;
    deliveries.push(context);
    continuations.set(context.delivery.id, continuation);
  }
  return deliveries.length > 0 ? { deliveries, continuations } : null;
}

function workInput(value: UsageLimitContinuation | undefined) {
  return value && { ...value, workSteps: workText(value.workSteps) };
}

export function requeueRecoveryNative(
  turnId: string,
  messages: readonly ConversationMessage[],
  deliveries: readonly DeliveryContext[],
  resume?: UsageLimitContinuation,
  failureReports?: ReadonlySet<string>,
  finished?: ReadonlyMap<string, UsageLimitContinuation>,
  appendSteps = "",
) {
  const result = callNative({
    op: "requeueRecovery",
    turnId,
    resume: workInput(resume),
    failureReports: [...(failureReports ?? [])],
    appendSteps: workText(appendSteps),
    deliveries: deliveries.map(({ delivery, resumeAfterUsageLimit }) => ({
      deliveryId: delivery.id,
      previous: workInput(resumeAfterUsageLimit),
      finished: workInput(finished?.get(delivery.id)),
    })),
    messages: resume
      ? []
      : messages.map((message) => ({
          id: message.id,
          turnId: message.turnId,
          author: message.author,
          itemType: message.itemType,
          text: message.text.replace(/[\ud800-\udfff]/gu, "\ufffd"),
          hasAttachments: (message.attachments?.length ?? 0) > 0,
          hasImage: message.imageGeneration !== undefined,
          hasVideo: message.videoGeneration !== undefined,
        })),
  });
  const parsed = typeof result?.json === "string" ? JSON.parse(result.json) : undefined;
  if (
    !parsed ||
    !Array.isArray(parsed.remove) ||
    !Array.isArray(parsed.entries) ||
    parsed.entries.length !== deliveries.length
  )
    return undefined;
  for (const entry of parsed.entries) if (entry.continuation === null) entry.continuation = undefined;
  return { remove: parsed.remove, entries: parsed.entries };
}
