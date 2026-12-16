import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentModelOption, AgentReasoningEffort, AgentSummary } from "@openbot/contracts/ipc";
import { defaultProviderModel } from "@openbot/contracts/ipc";
import { backgroundModel, withBackgroundEffort } from "../src/backend/agent/background-model";
import { backgroundModelNative, withBackgroundEffortNative } from "../src/backend/agent/background-model-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "background-model-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function agent(provider: AgentSummary["provider"], model: string): AgentSummary {
  return {
    id: "agent-1",
    name: "Ada",
    title: "Writer",
    description: "Writes short notes.",
    notifications: false,
    provider,
    model,
    reasoningEffort: "medium",
    threadId: null,
    workspacePath: "/workspace",
    preview: "",
    updatedAt: null,
    avatarSeed: "agent-1",
    avatarHue: null,
    avatarUrl: null,
  };
}

function model(
  provider: AgentModelOption["provider"],
  id: AgentModelOption["id"],
  extra: Partial<AgentModelOption> = {},
): AgentModelOption {
  return {
    provider,
    id,
    name: id,
    description: id,
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["none", "low", "medium", "high"],
    ...extra,
  };
}

interface BackgroundCase {
  readonly name: string;
  readonly agent: AgentSummary;
  readonly models: AgentModelOption[];
}

const backgroundCases: BackgroundCase[] = [
  {
    name: "own-missing",
    agent: agent("codex", "gpt-6-astra"),
    models: [model("codex", "gpt-6-luna")],
  },
  {
    name: "default-missing",
    agent: agent("codex", "gpt-6-astra"),
    models: [model("codex", "gpt-6-astra")],
  },
  {
    name: "default-equals-own",
    agent: agent("codex", "gpt-6-luna"),
    models: [model("codex", "gpt-6-luna"), model("codex", "gpt-6-astra")],
  },
  {
    name: "cheaper-default",
    agent: agent("codex", "gpt-6-astra"),
    models: [model("codex", "gpt-6-astra"), model("codex", "gpt-6-luna")],
  },
  {
    name: "cheaper-default-claude",
    agent: agent("claude", "claude-opus-4-8"),
    models: [model("claude", "claude-opus-4-8"), model("claude", "claude-haiku-5-5")],
  },
  {
    name: "own-price-null",
    agent: agent("codex", "gpt-unknown"),
    models: [model("codex", "gpt-unknown"), model("codex", "gpt-6-luna")],
  },
  {
    name: "smaller-price-null",
    agent: agent("grok", "grok-4.6"),
    models: [model("grok", "grok-4.6"), model("grok", "grok-4.7")],
  },
  {
    name: "provider-mismatch",
    agent: agent("codex", "gpt-6-astra"),
    models: [model("claude", "gpt-6-astra"), model("codex", "gpt-6-luna")],
  },
  {
    name: "duplicate-own-first-match",
    agent: agent("codex", "gpt-6-astra"),
    models: [model("codex", "gpt-6-astra"), model("codex", "gpt-6-astra"), model("codex", "gpt-6-luna")],
  },
  {
    name: "empty-models",
    agent: agent("codex", "gpt-6-astra"),
    models: [],
  },
];

for (const entry of backgroundCases) {
  process.env.OPENBOT_BACKGROUND_MODEL_DISABLED = "1";
  const expected = backgroundModel(entry.agent, entry.models);
  delete process.env.OPENBOT_BACKGROUND_MODEL_DISABLED;
  const native = backgroundModelNative(entry.agent, entry.models);
  const wired = backgroundModel(entry.agent, entry.models);
  const smallerIndex = entry.models.findIndex(
    (candidate) =>
      candidate.provider === entry.agent.provider && candidate.id === defaultProviderModel(entry.agent.provider),
  );
  const ownIndex = entry.models.findIndex(
    (candidate) => candidate.provider === entry.agent.provider && candidate.id === entry.agent.model,
  );
  const expectedKind =
    expected === null
      ? "none"
      : smallerIndex >= 0 && smallerIndex !== ownIndex && expected === entry.models[smallerIndex]
        ? "smaller"
        : "own";
  record(
    `background:${entry.name}`,
    wired === expected && same(wired, expected) && native !== undefined && native.kind === expectedKind,
    native !== undefined,
  );
}

interface EffortCase {
  readonly name: string;
  readonly model: AgentModelOption;
}

function effortModel(supported: AgentReasoningEffort[], configurable?: boolean): AgentModelOption {
  return model("codex", "gpt-6-luna", {
    supportedReasoningEfforts: supported,
    ...(configurable === undefined ? {} : { reasoningEffortConfigurable: configurable }),
  });
}

const effortCases: EffortCase[] = [
  { name: "non-configurable", model: effortModel(["low", "high"], false) },
  { name: "first-supported-skips-none", model: effortModel(["none", "low", "high"]) },
  { name: "canonical-order-wins", model: effortModel(["high", "minimal"]) },
  { name: "only-none-supported", model: effortModel(["none"]) },
  { name: "empty-supported", model: effortModel([]) },
  { name: "only-ultra", model: effortModel(["ultra"]) },
  { name: "configurable-true", model: effortModel(["medium"], true) },
];

for (const entry of effortCases) {
  process.env.OPENBOT_BACKGROUND_MODEL_DISABLED = "1";
  const expected = withBackgroundEffort(entry.model);
  delete process.env.OPENBOT_BACKGROUND_MODEL_DISABLED;
  const native = withBackgroundEffortNative(entry.model);
  const wired = withBackgroundEffort(entry.model);
  const sameRef = wired === entry.model && expected === entry.model;
  record(
    `effort:${entry.name}`,
    (sameRef ? native === null : native !== undefined && native !== null && wired.defaultReasoningEffort === native) &&
      same(wired, expected),
    native !== undefined,
  );
}

const failed = results.filter((entry) => !entry.pass);
const report = {
  total: results.length,
  failed: failed.length,
  nativeUsed: results.filter((entry) => entry.nativeUsed).length,
  cases: results,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(
  `${JSON.stringify({ total: report.total, failed: report.failed, nativeUsed: report.nativeUsed }, null, 2)}\n`,
);
if (report.failed > 0) {
  throw new Error(`${report.failed} background model case(s) differ. See ${join(outDir, "report.json")}`);
}
