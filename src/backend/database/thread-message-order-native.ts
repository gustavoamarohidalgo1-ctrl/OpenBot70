// biome-ignore-all format assist/source/organizeImports: compact token layout
import type { MessageOrderSummary, StoredTimeEntry, UnstoredTimeEntry } from "./thread-message-order-native-types";
export type { ChangedOrderEntry, MessageOrderSummary, StoredTimeEntry, UnstoredTimeEntry } from "./thread-message-order-native-types";
import { type NativeRecord, nativeAdapter, nativeDocument } from "../native-request";

export const callNative = nativeAdapter("database/thread-message-order");
export const { refreshOrderSqlNative, readOrderInputsNative } = callNative.api;

export function summaryValid(summary: MessageOrderSummary | null): boolean {
  if (summary === null) return true;
  return (
    (summary.turn === null || typeof summary.turn === "string") &&
    typeof summary.inputs === "string" &&
    typeof summary.keyed === "boolean"
  );
}

export function newMessageTimesNative(
  floorMs: number,
  stored: readonly StoredTimeEntry[],
  unstored: readonly UnstoredTimeEntry[],
): NativeRecord<"NewMessageTimesOutput"> | undefined {
  const result = callNative.select("envelope", { op: "newMessageTimes", floorMs, stored, unstored });
  if (!result) return undefined;
  return nativeDocument<NativeRecord<"NewMessageTimesOutput">>("object", JSON.stringify(result)) ?? undefined;
}
