import { type DynamicRecord, isBoolean, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { nativeAdapter, nativeDocument } from "../native-request";
import type { DeletedColumnStrings, DeletedScrubMode, JsonValue } from "./deleted-thread-messages-native-types";

export type { DeletedColumnStrings, DeletedScrubMode } from "./deleted-thread-messages-native-types";

const callNative = nativeAdapter("database/deleted-thread-messages");

export { callNative };
export const { messageIdNeedleNative } = callNative.api;
function decodeNative<T>(op: string, fields: DynamicRecord): T | undefined {
  const raw = callNative.select("text", { op, ...fields }, "json");
  return raw === undefined ? undefined : nativeDocument<T>("json", raw);
}
export function jsonValueOf(value: unknown, depth: number): JsonValue | undefined {
  if (depth > 100) return undefined;
  if (value === null || isString(value) || isBoolean(value)) return value;
  if (isNumber(value)) return Number.isFinite(value) ? value : undefined;
  if (Array.isArray(value)) {
    const result: JsonValue[] = [];
    for (const entry of value) {
      const converted = jsonValueOf(entry, depth + 1);
      if (converted === undefined) return undefined;
      result.push(converted);
    }
    return result;
  }
  if (!isDynamicRecord(value)) return undefined;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const result: { [key: string]: JsonValue } = {};
  for (const [key, entry] of Object.entries(value)) {
    const converted = jsonValueOf(entry, depth + 1);
    if (converted === undefined) return undefined;
    result[key] = converted;
  }
  return result;
}
export function scrubbedPayloadNative(
  payload: DynamicRecord,
  mode: DeletedScrubMode,
): DynamicRecord | null | undefined {
  const converted = jsonValueOf(payload, 0);
  if (!isDynamicRecord(converted)) return undefined;
  return decodeNative<DynamicRecord | null>("scrubPayloadDocument", {
    payload: converted,
    mode: mode.kind,
    messageId: mode.kind === "deleted" ? mode.messageId : "",
  });
}
export function keptIndexesNative(ids: readonly string[], deleted: readonly string[]): number[] | undefined {
  return decodeNative<number[]>("keptIndexesDocument", { ids, deleted });
}
export function messageIdColumnNative(value: unknown): DeletedColumnStrings | undefined {
  const converted = jsonValueOf(value, 0);
  if (converted === undefined) return undefined;
  return decodeNative<DeletedColumnStrings>("messageIdColumnDocument", { value: converted });
}
export function columnStringsNative(values: readonly unknown[]): DeletedColumnStrings | undefined {
  const converted = jsonValueOf([...values], 0);
  if (converted === undefined) return undefined;
  return decodeNative<DeletedColumnStrings>("columnStringsDocument", { values: converted });
}
