import type { AgentSummary, ConversationMessage, ConversationSnapshot } from "@openbot/contracts/ipc";
import { type DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import type { NativeRecord } from "../native-protocol";
import type { AgentModelChange } from "./agent-roster";
import type { MailboxProjectionState } from "./mailbox-projection";
import type { RetentionPruneBatch } from "./retention-pruner-types";
export type ConversationWriterNativeSource = NativeRecord<"ConversationWriterNativeSource">;
export type PersistConversationChangesNativeInput = NativeRecord<
  "PersistConversationChangesNativeInput",
  [ConversationMessage]
>;
export interface SnapshotResult {
  readonly kind: "saved";
  readonly revision: number;
  readonly omitted: readonly number[];
}
export interface IndexBatch {
  readonly indexed: number;
  readonly ready: boolean;
}
export type StagedFragment = NativeRecord<"ProviderHistoryImportDatabaseStageProviderHistoryFragment">;
type WriterResult =
  | (StagedFragment & { readonly kind: "staged" })
  | (NativeRecord<"ProviderHistoryCompactionBatch"> & { readonly kind: "compacted" })
  | SnapshotResult
  | (IndexBatch & { readonly kind: "indexed" })
  | (RetentionPruneBatch & { readonly kind: "pruned" });
export type NativeReply = NativeRecord<"ConversationWriterNativeReply"> | (WriterResult & { readonly id: number });
export interface MailboxChangesNativeInput {
  readonly messageIds: readonly string[];
  readonly deliveryIds: readonly string[];
  readonly draftIds: readonly string[];
  readonly generatedAttachmentIds: readonly string[];
  readonly reactionKeys: readonly string[];
  readonly idempotencyUpserts: readonly (readonly [string, string])[];
  readonly idempotencyDeletes: readonly string[];
  readonly messageLookup?: Readonly<Record<string, MailboxProjectionState["messages"][number]>> | null;
  readonly deliveryLookup?: Readonly<Record<string, MailboxProjectionState["deliveries"][number]>> | null;
}
export type MailboxNativeInput = NativeRecord<
  "MailboxNativeInput",
  [MailboxProjectionState, MailboxChangesNativeInput]
>;
export type PersistConversationAndMailboxNativeInput = NativeRecord<
  "PersistConversationAndMailboxNativeInput",
  [MailboxNativeInput, PersistConversationNativeInput]
>;
export type PersistConversationChangesAndMailboxNativeInput = NativeRecord<
  "PersistConversationChangesAndMailboxNativeInput",
  [MailboxNativeInput, PersistConversationChangesNativeInput]
>;
export type ImportProviderHistoryNativeInput = NativeRecord<"ImportProviderHistoryNativeInput", [ConversationMessage]>;
export type PersistConversationNativeInput = NativeRecord<"PersistConversationNativeInput", [ConversationSnapshot]>;
export type UpsertProviderHistoryMessageNativeInput = NativeRecord<
  "UpsertProviderHistoryMessageNativeInput",
  [ConversationMessage]
>;
export type DeleteThreadHistoryNativeInput = NativeRecord<"DeleteThreadHistoryNativeInput">;
export type ReplaceAgentsNativeInput = NativeRecord<"ReplaceAgentsNativeInput", [AgentSummary, AgentModelChange]>;
export type PersistStreamingMessageNativeInput = NativeRecord<
  "PersistStreamingMessageNativeInput",
  [ConversationMessage]
>;
export type StreamingBatchItemResult =
  | { readonly revision: number }
  | { readonly error: Error; readonly retry: boolean };
export type AppendConversationMessageNativeInput = NativeRecord<
  "AppendConversationMessageNativeInput",
  [ConversationMessage]
>;
export type NativeWriterSuccess = NativeRecord<"NativeWriterSuccess"> | WriterResult;
export type SnapshotWrite = Omit<PersistConversationNativeInput, "recovery"> & {
  readonly mailbox?: MailboxNativeInput;
};
export type StreamUpdate = Omit<PersistStreamingMessageNativeInput, "message"> & {
  readonly message: ConversationMessage | null;
  readonly snapshotRevision: number;
};
export interface NativeWriterHandle {
  readonly alive: () => boolean;
  readonly run: (id: number, request: DynamicRecord) => Effect.Effect<NativeWriterSuccess, Error>;
  readonly close: () => Effect.Effect<void>;
  readonly killNow: () => void;
}
export interface WriterInputs {
  PersistConversationChangesNativeInput: PersistConversationChangesNativeInput;
  AppendConversationMessageNativeInput: AppendConversationMessageNativeInput;
  UpsertProviderHistoryMessageNativeInput: UpsertProviderHistoryMessageNativeInput;
  DeleteThreadHistoryNativeInput: DeleteThreadHistoryNativeInput;
  ReplaceAgentsNativeInput: ReplaceAgentsNativeInput;
  ImportProviderHistoryNativeInput: ImportProviderHistoryNativeInput;
}
export type WriterField = readonly [string, "required" | "emptyList" | "false" | "null"];
