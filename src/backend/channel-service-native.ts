// biome-ignore-all format assist/source/organizeImports: compact token layout
import type { Channel, ChannelTask } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import type { ChannelAssignment } from "./channel-store";
import { nativeAdapter } from "./native-request";
export const scheduler = nativeAdapter("channel-service");
export const {withdrawPendingNative, eventDecisionNative, syncQueueHoldsNative, pendingReturnDecisionNative} = scheduler.api;
const resultOf = <T>(input: DynamicRecord): T | undefined => {const raw = scheduler(input); if (raw === undefined) return undefined; const parsed: T = JSON.parse(JSON.stringify(raw)); return parsed;};
export const routingPromptNative = (input: DynamicRecord): {prompt: string; tooLong: boolean; keys: [string, string][];} | undefined => resultOf<{prompt: string; tooLong: boolean; keys: [string, string][];}>({op: "routingPrompt", ...input});
export const sendDecisionNative = (input: DynamicRecord): {continuedIds: string[]; continued: ChannelTask[]; resumed: ChannelTask[]; repliedMember: string | null; stopped: ChannelTask[]; interrupted: ChannelTask[];} | undefined => resultOf<{continuedIds: string[]; continued: ChannelTask[]; resumed: ChannelTask[]; repliedMember: string | null; stopped: ChannelTask[]; interrupted: ChannelTask[];}>({op: "sendDecision", ...input});
export const saveValidationNative = (input: DynamicRecord): {error: string | null;} | undefined => resultOf<{error: string | null;}>({op: "saveValidation", ...input});
export const saveTasksNative = (input: DynamicRecord): {tasks: ChannelTask[]; removed: ChannelTask[];} | undefined => resultOf<{tasks: ChannelTask[]; removed: ChannelTask[];}>({op: "saveTasks", ...input});
export const archiveTasksNative = (input: DynamicRecord): {error: string | null; tasks: ChannelTask[]; interrupted: ChannelTask[];} | undefined => resultOf<{error: string | null; tasks: ChannelTask[]; interrupted: ChannelTask[];}>({op: "archiveTasks", ...input});
export const settleUnrunNative = (input: DynamicRecord): {complete: boolean; turnId: string | null; assignment: ChannelAssignment; tasks: ChannelTask[];} | undefined => resultOf<{complete: boolean; turnId: string | null; assignment: ChannelAssignment; tasks: ChannelTask[];}>({op: "settleUnrun", ...input});
export const removeDeletedMembersNative = (input: DynamicRecord): Channel | null | undefined => {const result = resultOf<{channel: Channel | null;}>({op: "removeDeletedMembers", ...input}); return result === undefined ? undefined : result.channel ?? null;};
export const handoffRefusalNative = (input: DynamicRecord): {reason: string; logReason: string;} | undefined => resultOf<{reason: string; logReason: string;}>({op: "handoffRefusal", ...input});
export const handoffAcceptedNative = (input: DynamicRecord): string | undefined => resultOf<{instruction: string;}>({op: "handoffAccepted", ...input})?.instruction;
export const resultToolTextNative = (input: DynamicRecord): string | undefined => resultOf<{text: string;}>({op: "resultToolText", ...input})?.text;
export const cancelRunNative = (input: DynamicRecord): {refusal: {reason: string; logReason: string;} | null; taskLabel: string; instruction: string;} | undefined => resultOf<{refusal: {reason: string; logReason: string;} | null; taskLabel: string; instruction: string;}>({op: "cancelRun", ...input});
