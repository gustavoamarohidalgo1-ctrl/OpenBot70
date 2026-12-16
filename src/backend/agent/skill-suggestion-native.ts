import type { PendingSuggestionScanEntry, SkillToolDetailNative } from "./skill-suggestion-native-types";

export type {
  PendingSuggestionScanEntry,
  SkillToolDetailNative,
  SkillToolSummaryNative,
} from "./skill-suggestion-native-types";

import type { ConversationMessage } from "@openbot/contracts/ipc";
import { type NativeRecord, nativeRequestModes } from "../native-request";
import type { WorkStep } from "./skill-suggestion";

const request = nativeRequestModes("openbot_skill_suggestion");
const base = request("utf8_retry", false, true);
const api = base.operations("agent/skill-suggestion");
export const callNative = Object.assign(base, { api });
export const { skillSuggestionNoteTextNative, skillSummaryNative, clearBeforeIndexNative, clearedChatBlocksNative } =
  api;

export function messagesAt(
  messages: readonly ConversationMessage[],
  indices: readonly number[],
): ConversationMessage[] {
  return indices.flatMap((index) => {
    const message = messages[index];
    return message === undefined ? [] : [message];
  });
}

export function skillSuggestionMessagesNative(
  messages: readonly ConversationMessage[],
): ConversationMessage[] | undefined {
  const result = callNative.select("numbers", { op: "suggestionMessagesFromMessages", messages }, "indices");
  return result ? messagesAt(messages, result) : undefined;
}

export function skillSuggestionSavedNative(
  messages: readonly ConversationMessage[],
  index: number,
): boolean | undefined {
  return callNative.select("boolean", { op: "suggestionSavedFromMessages", messages, index }, "saved");
}

export function workStepsNative(messages: readonly ConversationMessage[]): WorkStep[] | undefined {
  return callNative.decode("workStepsNative", { op: "workStepsFromMessages", messages });
}

export const skillDetailNative = (skill: NativeRecord<"SkillDetailInput">): SkillToolDetailNative | undefined =>
  callNative.decode("skillDetailNative", { op: "skillDetailFromInput", skill });

export function pendingSuggestionScanNative(
  entries: readonly PendingSuggestionScanEntry[],
  deliveryId: string,
):
  | {
      readonly kind: "none" | "stop" | "found";
      readonly index: number | null;
      readonly clearedAt: number | null;
    }
  | undefined {
  const result = callNative.decode("pendingSuggestionScanNative", {
    op: "pendingSuggestionScan",
    entries,
    deliveryId,
  });
  return result ? { kind: result.kind, index: result.index ?? null, clearedAt: result.clearedAt ?? null } : undefined;
}

export function clearedChatBoundsNative(
  resets: readonly boolean[],
  clearedAt: number,
): { readonly start: number; readonly end: number } | undefined {
  return api.clearedChatBounds([...resets], clearedAt);
}
