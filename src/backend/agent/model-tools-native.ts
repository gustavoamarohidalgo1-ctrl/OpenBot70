import type {
  AgentAccountSetupNative,
  ReasoningEffortKindNative,
  RequestedToolModelNative,
} from "./model-tools-native-types";

export type {
  AgentAccountSetupNative,
  ProviderNotReadyKind,
  ReasoningEffortKindNative,
  RequestedToolModelNative,
} from "./model-tools-native-types";

import * as n0 from "@openbot/contracts/ipc";
import { nativeAdapter } from "../native-request";
import type { ModelRequest, ProviderStatusRow } from "./model-tools";

export const callNative = nativeAdapter("agent/model-tools");
export const operations = callNative.exports;

export const providerCanRunNative = (provider: string, statuses: readonly ProviderStatusRow[]) =>
  callNative.select("boolean", { op: "providerCanRunRows", provider, statuses }, "canRun");

export const agentReasoningEffortNative = (provider: string, model: string, models: readonly n0.AgentModelOption[]) =>
  callNative.select("boolean", { op: "agentReasoningEffortRows", provider, model, models }, "include");

export const reasoningEffortKindNative = (
  model: n0.AgentModelOption,
  effort: n0.AgentReasoningEffort,
): ReasoningEffortKindNative | undefined =>
  callNative.decode("reasoningEffortKindNative", { op: "reasoningEffortKindFromModel", model, effort });

export const modelListNative = (models: readonly n0.AgentModelOption[], provider?: string) =>
  callNative.select("text", { op: "modelListFromModels", models, selected: provider ?? null }, "text");

export function requestedToolModelNative(
  request: ModelRequest,
  models: readonly n0.AgentModelOption[],
): RequestedToolModelNative | undefined {
  return callNative.decode("requestedToolModelNative", { op: "requestedToolModelFromRequest", request, models });
}

export function agentAccountSetupNative(
  agent: Pick<n0.AgentSummary, "providerAccountId" | "backupModels" | "usageLimitReturn">,
): AgentAccountSetupNative | undefined {
  const result = callNative.decode("agentAccountSetupNative", { op: "accountSetupFromAgent", agent });
  if (!result) return undefined;
  const { providerAccountId, backupModels, usageLimitReturn } = result;
  const order: n0.AgentBackupModelChoice[] = [];
  for (const entry of backupModels?.order ?? []) {
    if (!n0.isAgentProvider(entry.provider) || !n0.isAgentModel(entry.model)) return undefined;
    order.push({ ...entry, provider: entry.provider });
  }
  const backup = backupModels && { automatic: backupModels.automatic, order };
  if (!usageLimitReturn) return { providerAccountId, backupModels: backup, usageLimitReturn: null };
  const { provider, model, cause, ...usage } = usageLimitReturn;
  if (!n0.isAgentProvider(provider) || !n0.isAgentModel(model)) return undefined;
  return {
    providerAccountId,
    backupModels: backup,
    usageLimitReturn: {
      provider,
      model,
      ...usage,
      ...(cause === "provider-error" ? { cause: "provider-error" as const } : {}),
    },
  };
}
