import type { RecordUsageDecision } from "./agent-usage-native-types";

export type { RecordUsageDecision } from "./agent-usage-native-types";

import { KEY_ONLY_PROVIDERS } from "@openbot/contracts/agent-providers";
import type { ConversationMessage, UsageTokens } from "@openbot/contracts/ipc";
import type { NativeRecord } from "../native-protocol";
import { createNativeRequest } from "../native-request";
import type { NativeKind, NativeValues } from "../native-values-types";
import type { TurnModelUsage, UsageSample } from "./agent-usage-types";

type CounterPlan = {
  checkpoint: UsageTokens;
  delta: UsageTokens;
  record: boolean;
  includeCost: boolean;
  writeCost: boolean;
  probeSession: boolean;
  cost: string | null;
  reportedDelta: string | null;
};

const request = createNativeRequest("openbot_agent_usage", "utf8_growing");

function select<K extends NativeKind>(kind: K, input: unknown, field = "value"): NativeValues[K] | undefined {
  const saved = process.env.OPENBOT_AGENT_USAGE_DISABLED;
  if (saved === "1") delete process.env.OPENBOT_AGENT_USAGE_DISABLED;
  try {
    return request.select(kind, input, field);
  } finally {
    if (saved === "1") process.env.OPENBOT_AGENT_USAGE_DISABLED = saved;
  }
}

function costText(cost: unknown): string | null {
  return typeof cost === "number" ? String(cost) : null;
}

export function counterPlanNative(
  sample: UsageSample,
  tokens: UsageTokens,
  stored: UsageTokens | null,
  previousCost: unknown,
) {
  const result = select(
    "record",
    {
      op: "counterPlanFull",
      sample: { ...sample, reportedCost: costText(sample.reportedCost) },
      tokens,
      stored,
      previousCost: costText(previousCost),
    },
    "value",
  );
  if (result === undefined) return undefined;
  const plan: CounterPlan = JSON.parse(JSON.stringify(result));
  return {
    checkpoint: plan.checkpoint,
    delta: plan.delta,
    record: plan.record,
    includeCost: plan.includeCost,
    writeCost: plan.writeCost,
    probeSession: plan.probeSession,
    reportedCost: plan.cost === null ? null : Number(plan.cost),
    reportedDelta: plan.reportedDelta === null ? null : Number(plan.reportedDelta),
  };
}

export function turnModelsNative(rows: readonly TurnModelUsage[]): TurnModelUsage[] | undefined {
  const models = select("records", { op: "turnModelsFull", rows }, "models");
  return models === undefined ? undefined : JSON.parse(JSON.stringify(models));
}

export function turnTotalsNative(rows: readonly { tokens: UsageTokens; cost: number | null }[]) {
  const result = select(
    "record",
    {
      op: "turnTotalsFull",
      rows: rows.map(({ tokens, cost }) => ({ tokens, cost: costText(cost) })),
    },
    "value",
  );
  if (result === undefined) return undefined;
  const totals: { tokens: number; cachedInput: number; cost: string | null } = JSON.parse(JSON.stringify(result));
  return {
    tokens: totals.tokens,
    cachedInput: totals.cachedInput,
    costUsd: totals.cost === null ? null : Number(totals.cost),
  };
}

export function recordUsageNative(
  input: NativeRecord<"RecordUsageInput", [ConversationMessage]>,
): RecordUsageDecision | undefined {
  const result = select("record", { op: "recordUsageFull", input }, "value");
  return result === undefined ? undefined : JSON.parse(JSON.stringify(result));
}

export function reportedCostBasisNative(provider: string): string | undefined {
  return select("text", { op: "costBasis", provider, keyOnlyProviders: KEY_ONLY_PROVIDERS }, "text");
}
