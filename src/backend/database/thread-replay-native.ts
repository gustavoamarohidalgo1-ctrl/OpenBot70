import { AGENT_PROVIDERS, type ConversationSnapshot } from "@openbot/contracts/ipc";
import { type DynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { isPlainJsonValue } from "../native-guards";
import { type NativeRecord, nativeAdapter } from "../native-request";
import type { AgentHistoryReadResult, AgentHistorySelection, AgentHistoryStep } from "./agent-history-queries";
import { decodeConversationMessageJson } from "./database-rows";
import type { ProviderSession } from "./provider-sessions";
import type { HistoryPlanConstants, PreparedHistoryPlan } from "./thread-replay-native-types";
import type { StoredThreadSummary } from "./thread-summaries";

export type { HistoryPlanConstants, PreparedHistoryPlan } from "./thread-replay-native-types";

const callNative = nativeAdapter("database/thread-replay");

export type ReplayEvent =
  | ({
      kind: "bind";
      source: number;
      sequence: number;
    } & Pick<ProviderSession, "id" | "model" | "effort" | "state">)
  | { kind: "deactivate"; ids: string[] }
  | { kind: "configure"; sequence: number; id: string; model?: string; effort?: string }
  | { kind: "snapshot"; activeTurnId: string | null; bindings: Array<[string, string | null]> };

export function threadProjectionNative(events: readonly ReplayEvent[], latest: ConversationSnapshot) {
  return callNative.decode("threadProjectionNative", {
    op: "threadProjectionSnapshot",
    events,
    latest,
  });
}

export function providerSessionNative(value: DynamicRecord | null): ProviderSession | null | undefined {
  if (value !== null && !isPlainJsonValue(value)) return undefined;
  return callNative.api.providerSession(value, AGENT_PROVIDERS);
}

export function summaryNative(value: DynamicRecord | null): StoredThreadSummary | null | undefined {
  if (value !== null && !isPlainJsonValue(value)) return undefined;
  return callNative.decode("summaryNative", { op: "summary", record: value });
}

export function turnSessionIdsNative(value: unknown): Array<[string, string | null]> | undefined {
  if (value !== undefined && value !== null && !isPlainJsonValue(value)) return undefined;
  return callNative.decode("turnSessionIdsNative", { op: "turnSessionIds", value: value ?? null });
}

export function prepareHistoryPlanNative(
  fields: NativeRecord<"PrepareHistoryPlanInput", [AgentHistorySelection, HistoryPlanConstants]>,
): PreparedHistoryPlan | undefined {
  return callNative.api.prepareHistoryPlan(fields.agentId, fields.threadId, fields.selection, fields.constants);
}

export function historyRowsStepNative(
  fields: NativeRecord<"HistoryRowsStepInput", [AgentHistorySelection, HistoryPlanConstants]>,
): AgentHistoryStep | undefined {
  return callNative.api.historyRowsStep(
    fields.bindings,
    fields.threadId,
    fields.selection,
    fields.anchorMessageId,
    fields.constants,
  );
}

export function historyMessagesNative(rows: readonly DynamicRecord[]): AgentHistoryReadResult["messages"] | undefined {
  const messages: AgentHistoryReadResult["messages"][number]["message"][] = [];
  for (const row of rows) {
    if (!("provider_session_id" in row) || !("before_reset" in row)) return undefined;
    const messageJson = row.message_json;
    if (!isString(messageJson)) return undefined;
    const providerSessionId = row.provider_session_id;
    const beforeReset = row.before_reset;
    if (providerSessionId !== undefined && providerSessionId !== null && !isPlainJsonValue(providerSessionId))
      return undefined;
    if (beforeReset !== undefined && beforeReset !== null && !isPlainJsonValue(beforeReset)) return undefined;
    try {
      messages.push(decodeConversationMessageJson(messageJson));
    } catch {
      return undefined;
    }
  }
  const result = callNative.select("records", { op: "historyMessagesFull", rows, messages }, "messages");
  if (result === undefined) return undefined;
  return JSON.parse(JSON.stringify(result));
}
