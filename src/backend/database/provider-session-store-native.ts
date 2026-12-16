// biome-ignore-all format assist/source/organizeImports: compact token layout
import type { ProviderSessionRowFields } from "./provider-session-store-native-types";
export type { ProviderSessionRowFields } from "./provider-session-store-native-types";
import { randomUUID } from "node:crypto";
import { AGENT_PROVIDERS, type AgentProviderId } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { isPlainJsonValue } from "../native-guards";
import { type NativeRecord, nativeAdapter, nativeDocument } from "../native-request";
import type { PreparedBindProviderSession, ProviderSession } from "./provider-sessions";

const callNative = nativeAdapter("database/provider-session-store");
function parseObject<T>(value: unknown): T | undefined {
  if (value === undefined || value === null) return undefined;
  return nativeDocument<T>("object", JSON.stringify(value)) ?? undefined;
}

export function decodeSessionRowNative(value: unknown): ProviderSessionRowFields | null | undefined {
  if (value !== null && value !== undefined && !isPlainJsonValue(value)) return undefined;
  return callNative.decode("decodeSessionRowNative", {
    op: "decodeSessionRow",
    record: value ?? null,
    providers: AGENT_PROVIDERS,
  });
}

export function toProviderSessionNative(row: ProviderSessionRowFields): ProviderSession | undefined {
  return parseObject<ProviderSession>(callNative({ op: "toProviderSession", row })?.value);
}

export function prepareBindNative(
  input: NativeRecord<"PrepareBindInput", [AgentProviderId]>,
): PreparedBindProviderSession | undefined {
  return parseObject<PreparedBindProviderSession>(
    callNative({
      op: "prepareBind",
      threadId: input.threadId,
      provider: input.provider,
      externalSessionId: input.externalSessionId,
      model: input.model,
      effort: input.effort,
      resumeCursor: input.resumeCursor ?? null,
      providers: AGENT_PROVIDERS,
      now: new Date().toISOString(),
      id: randomUUID(),
      eventId: randomUUID(),
    }),
  );
}

export function columnStringsNative(rows: readonly DynamicRecord[], key: string): string[] | undefined {
  if (!rows.every((row) => isPlainJsonValue(row))) return undefined;
  return parseObject<{ value: string[] }>(callNative({ op: "columnStrings", rows, key }))?.value;
}
