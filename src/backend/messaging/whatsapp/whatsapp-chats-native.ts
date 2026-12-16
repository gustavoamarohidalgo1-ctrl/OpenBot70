// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {
  WhatsAppMatchEntryNative,
  WhatsAppRecentEntryNative,
  WhatsAppRecentKeepNative,
  WhatsAppRecentKeyNative,
} from "./whatsapp-chats-native-types";
export type {
  WhatsAppHistoryEntryNative,
  WhatsAppMatchEntryNative,
  WhatsAppMenuEntryNative,
  WhatsAppRecentEntryNative,
  WhatsAppRecentKeepNative,
  WhatsAppRecentKeyNative,
} from "./whatsapp-chats-native-types";
import { resolve } from "node:path";
import { type NativeRecord, nativeAdapter } from "../../native-request";

export const callNative = nativeAdapter(
  "messaging/whatsapp/whatsapp-chats",
  () => resolve(__dirname, "../../../native/target/release"),
);
export const safeIndices = (indices: number[] | undefined) =>
  indices?.every(Number.isSafeInteger) ? indices : undefined;
export const indexResult = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= -1 ? value : undefined;
export const { whatsappTrimmedNameNative } = callNative.api;

export function whatsappRecentKeepNative(
  entries: readonly WhatsAppRecentKeyNative[],
  newId: string,
  newChatJid: string,
): WhatsAppRecentKeepNative | undefined {
  return callNative.shape(
    { op: "recentKeep", entries, newId, newChatJid },
    { keep: "boolean", shifted: "boolean" },
    "",
  );
}

export function whatsappRecentIndicesNative(
  input: NativeRecord<"WhatsappRecentIndicesInput", [WhatsAppRecentEntryNative]>,
): number[] | undefined {
  return safeIndices(callNative.decode("messagingChatIndices", { op: "recentIndices", ...input }));
}

export function whatsappMapEvictionsNative(
  keys: readonly string[],
  newKey: string,
  cap: number,
): string[] | undefined {
  return callNative.select("strings", { op: "mapEvictions", keys, newKey, cap }, "evict");
}

export function whatsappMatchIndexNative(
  entries: readonly WhatsAppMatchEntryNative[],
  chatJid: string,
  messageId: string,
  authorId: string,
): number | undefined {
  return indexResult(
    callNative.decode("messagingWhatsAppMatch", { op: "matchIndex", entries, chatJid, messageId, authorId }),
  );
}
