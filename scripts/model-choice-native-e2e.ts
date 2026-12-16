import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentModelOption, AgentProviderId } from "@openbot/contracts/ipc";
import {
  developmentDefaultsApply,
  lightModel,
  type ProviderPreference,
  startingModel,
} from "../src/backend/agent/model-choice";
import {
  developmentDefaultsApplyNative,
  lightModelNative,
  startingModelNative,
} from "../src/backend/agent/model-choice-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "model-choice-native-e2e");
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

function model(provider: AgentProviderId, id: string): AgentModelOption {
  return {
    provider,
    id,
    name: id,
    description: id,
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["none", "low", "medium"],
  };
}

const codexModels: AgentModelOption[] = [model("codex", "gpt-6-luna"), model("codex", "gpt-6-astra")];
const mixedModels: AgentModelOption[] = [
  model("claude", "claude-sonnet-5-5"),
  model("codex", "gpt-6-luna"),
  model("codex", "gpt-6-astra"),
];

interface StartingCase {
  readonly name: string;
  readonly provider: AgentProviderId;
  readonly models: AgentModelOption[];
  readonly preference: ProviderPreference;
  readonly nativeExpected: boolean;
}

const startingCases: StartingCase[] = [
  {
    name: "preference-hit",
    provider: "codex",
    models: codexModels,
    preference: { provider: "codex", model: "gpt-6-astra" },
    nativeExpected: true,
  },
  {
    name: "preference-other-provider",
    provider: "codex",
    models: mixedModels,
    preference: { provider: "claude", model: "claude-sonnet-5-5" },
    nativeExpected: true,
  },
  {
    name: "preference-missing-falls-to-default",
    provider: "codex",
    models: codexModels,
    preference: { provider: "codex", model: "gpt-nope" },
    nativeExpected: true,
  },
  {
    name: "null-preference-default",
    provider: "codex",
    models: codexModels,
    preference: { provider: "codex", model: null },
    nativeExpected: true,
  },
  {
    name: "default-missing-first-provider",
    provider: "codex",
    models: [model("codex", "gpt-6-astra")],
    preference: { provider: "codex", model: null },
    nativeExpected: true,
  },
  {
    name: "no-provider-match",
    provider: "claude",
    models: codexModels,
    preference: { provider: "claude", model: null },
    nativeExpected: true,
  },
  {
    name: "empty-models",
    provider: "codex",
    models: [],
    preference: { provider: "codex", model: "gpt-6-luna" },
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    provider: "codex",
    models: [model("codex", "gpt-café")],
    preference: { provider: "codex", model: "gpt-café" },
    nativeExpected: false,
  },
];

for (const entry of startingCases) {
  process.env.OPENBOT_MODEL_CHOICE_DISABLED = "1";
  const expected = startingModel(entry.provider, entry.models, entry.preference);
  delete process.env.OPENBOT_MODEL_CHOICE_DISABLED;
  const native = startingModelNative(entry.provider, entry.models, entry.preference);
  const expectedIndex = expected === null ? null : entry.models.indexOf(expected);
  record(
    `starting:${entry.name}`,
    startingModel(entry.provider, entry.models, entry.preference) === expected &&
      (entry.nativeExpected ? native === expectedIndex : native === undefined),
    native !== undefined,
  );
}

interface LightCase {
  readonly name: string;
  readonly provider: AgentProviderId;
  readonly models: AgentModelOption[];
  readonly nativeExpected: boolean;
}

const lightCases: LightCase[] = [
  { name: "codex-luna", provider: "codex", models: codexModels, nativeExpected: true },
  { name: "codex-second-light", provider: "codex", models: [model("codex", "gpt-5.6-luna")], nativeExpected: true },
  { name: "claude-haiku", provider: "claude", models: [model("claude", "claude-haiku-5-5")], nativeExpected: true },
  { name: "claude-no-light", provider: "claude", models: [model("claude", "claude-sonnet-5-5")], nativeExpected: true },
  { name: "grok-no-light-list", provider: "grok", models: [model("grok", "grok-4.6")], nativeExpected: true },
  { name: "empty-models", provider: "codex", models: [], nativeExpected: true },
  {
    name: "nonascii-fallback",
    provider: "codex",
    models: [model("codex", "café-model")],
    nativeExpected: false,
  },
];

const LIGHT_IDS: Record<string, string[]> = {
  claude: ["claude-haiku-5-5"],
  codex: ["gpt-6-luna", "gpt-5.6-luna"],
};

for (const entry of lightCases) {
  process.env.OPENBOT_MODEL_CHOICE_DISABLED = "1";
  const expected = lightModel(entry.provider, entry.models);
  delete process.env.OPENBOT_MODEL_CHOICE_DISABLED;
  const native = lightModelNative(entry.provider, entry.models, LIGHT_IDS[entry.provider] ?? []);
  const expectedIndex = expected === null ? null : entry.models.indexOf(expected);
  record(
    `light:${entry.name}`,
    lightModel(entry.provider, entry.models) === expected &&
      (entry.nativeExpected ? native === expectedIndex : native === undefined),
    native !== undefined,
  );
}

interface DefaultsCase {
  readonly name: string;
  readonly preference: ProviderPreference;
  readonly developmentDefaults: boolean;
}

const defaultsCases: DefaultsCase[] = [
  { name: "builtin-on", preference: { provider: "codex", model: null }, developmentDefaults: true },
  { name: "builtin-off", preference: { provider: "codex", model: null }, developmentDefaults: false },
  {
    name: "model-chosen",
    preference: { provider: "codex", model: "gpt-6-luna" },
    developmentDefaults: true,
  },
  { name: "other-provider", preference: { provider: "claude", model: null }, developmentDefaults: true },
];

for (const entry of defaultsCases) {
  process.env.OPENBOT_MODEL_CHOICE_DISABLED = "1";
  const expected = developmentDefaultsApply(entry.preference, entry.developmentDefaults);
  delete process.env.OPENBOT_MODEL_CHOICE_DISABLED;
  const native = developmentDefaultsApplyNative(entry.preference, entry.developmentDefaults, "codex");
  record(
    `defaults:${entry.name}`,
    developmentDefaultsApply(entry.preference, entry.developmentDefaults) === expected && native === expected,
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
  throw new Error(`${report.failed} model choice case(s) differ. See ${join(outDir, "report.json")}`);
}
