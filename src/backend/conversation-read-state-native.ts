import type { ConversationReadStateRequest } from "./conversation-read-state-native-types";

export type { ConversationMessageOrderKey, StoredCursorNative } from "./conversation-read-state-native-types";

import { READ_EXCLUDED_ITEM_TYPE_PREFIXES, READ_EXCLUDED_ITEM_TYPES } from "@openbot/contracts/conversation-read";
import type { ConversationReadState, ConversationSnapshot } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import type { ThreadUnreadMemo } from "./conversation-read-store-types";
import { finiteNumbers } from "./native-guards";
import { nativeDocument, nativeStringFilter, requireNative } from "./native-request";

const callReadState = nativeStringFilter("openbot_native_conversation_read_state_v1");
const snapshotExclusions = {
  excludedTypes: READ_EXCLUDED_ITEM_TYPES,
  excludedPrefixes: READ_EXCLUDED_ITEM_TYPE_PREFIXES,
};
const document = <T>(request: unknown, container: "object" | "json" = "object"): T | undefined =>
  nativeDocument<T>(container, callReadState(JSON.stringify(request)));
export const callNative = (request: ConversationReadStateRequest): DynamicRecord | undefined =>
  document<DynamicRecord>(request);

export function migrationCursorNative(row: unknown): string | null | undefined {
  if (!finiteNumbers(row)) return undefined;
  return document<string | null>(
    { op: "migrationCursorValue", rowPresent: row !== undefined, row: row ?? null },
    "json",
  );
}

type Transition =
  | { missingBoundary: true }
  | {
      missingBoundary: false;
      event: "initialized" | "marked" | null;
      throughMessageId: string | null;
      state: ConversationReadState | null;
    };

export function snapshotTransitionNative(
  snapshot: ConversationSnapshot,
  action: "load" | "read" | "unread",
  stored: string | null | undefined,
  throughMessageId: string | null,
  baseline: string | null,
): Transition {
  const request = {
    op: "snapshotTransitionDocument",
    action,
    stored,
    throughMessageId,
    baseline,
    snapshot,
    ...snapshotExclusions,
  };
  return requireNative(document<Transition>(request));
}

export function unreadMemoNative(
  sequence: number | null,
  memo: ThreadUnreadMemo | undefined,
  throughMessageId: string | null,
  threadCount: number,
) {
  const request = {
    op: "unreadMemo",
    sequence,
    threadCount,
    previousSequence: memo?.changeSequence,
    cursorCount: memo?.states.size ?? 0,
    known: memo?.states.get(throughMessageId),
  };
  return requireNative(
    document<{ hit: ConversationReadState | null; reset: boolean; clearThreads: boolean; clearCursors: boolean }>(
      request,
    ),
  );
}

export function unreadRowNative(row: DynamicRecord | undefined, throughMessageId: string | null) {
  return requireNative(document<{ state: ConversationReadState | null }>({ op: "unreadRow", row, throughMessageId }))
    .state;
}

export function stateFromSnapshotNative(
  snapshot: ConversationSnapshot,
  throughMessageId: string | null,
): ConversationReadState | undefined {
  return document<ConversationReadState>({
    op: "stateFromSnapshotDocument",
    throughMessageId,
    snapshot,
    ...snapshotExclusions,
  });
}
