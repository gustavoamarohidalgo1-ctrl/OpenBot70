import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { AGENT_REASONING_EFFORTS, type AgentSessionSettingValue } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  type AcpModel,
  effortWireValue,
  listedEffort,
  reasoningEffortWireValues,
  selectValues,
} from "../src/backend/acp-configuration";
import {
  callNative,
  groupedModelOptionNative,
  isEffortOptionNative,
  listedCurrentModelNative,
  listedEffortNative,
  listsModelsWithoutEffortsNative,
  listsValueNative,
  modelsFromConfigNative,
  normalizeEffortNative,
  reasoningEffortWireValuesNative,
  reasoningFromConfigNative,
  selectValuesNative,
  withCurrentValueNative,
} from "../src/backend/acp-configuration-native";
import type { NativeRecord } from "../src/backend/native-protocol";

function sessionModelsNative(
  response: NativeRecord<"SessionSetupResponse", [SessionConfigOption]>,
  categories: readonly string[],
  option?: Extract<SessionConfigOption, { type: "select" }>,
) {
  return callNative.decode("acpSessionModels", {
    op: "sessionModels",
    response: { models: response.models },
    options: response.configOptions ?? [],
    validEfforts: AGENT_REASONING_EFFORTS,
    categories,
    option,
  });
}

function effortWireValueNative(
  values: readonly string[],
  effort: string,
  validEfforts: readonly string[],
): string | undefined {
  const text = callNative.select("text", {
    op: "effortWireValue",
    values: [...values],
    effort,
    validEfforts: [...validEfforts],
  });
  return text === "null" ? undefined : text;
}
type SessionSetupResponse = NativeRecord<"SessionSetupResponse", [SessionConfigOption]>;
type ModelOption = Extract<SessionConfigOption, { type: "select" }>;
type WireModel = Omit<AcpModel, "reasoningEffortWireValues"> & {
  reasoningEffortWireValues: Record<string, string>;
};
const EFFORT_CATEGORIES: readonly string[] = ["thought_level"];
function isModelOption(option: SessionConfigOption): option is ModelOption {
  return option.type === "select" && option.category === "model";
}
function sessionModels(
  response: SessionSetupResponse,
  effortCategories: readonly string[] = EFFORT_CATEGORIES,
  option?: ModelOption,
) {
  const native = sessionModelsNative(response, effortCategories, option);
  if (native) {
    const models = readModels(native.models);
    if (models) return { ...native, models };
  }
  throw new Error("Native operation is unavailable.");
}
function readModels(models: WireModel[] | undefined): AcpModel[] | undefined {
  if (!models) return;
  try {
    return models.map((model) => ({
      ...model,
      reasoningEffortWireValues: new Map(Object.entries(model.reasoningEffortWireValues)),
    }));
  } catch {
    return;
  }
}
function normalizeEffort(value: string): string | null {
  const native = normalizeEffortNative(value, AGENT_REASONING_EFFORTS);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function listsValue(options: readonly SessionConfigOption[], configId: string, value: string): boolean {
  const native = listsValueNative(options, configId, value);
  if (native !== undefined) return native;
  const option = options.find((candidate) => candidate.id === configId);
  return option?.type === "select" && selectValues(option).some((entry) => entry.value === value);
}
function listedCurrentModel(response: SessionSetupResponse): string | null {
  const native = listedCurrentModelNative(response);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function withCurrentValue(
  options: readonly SessionConfigOption[],
  configId: string,
  value: AgentSessionSettingValue,
): SessionConfigOption[] {
  const native = withCurrentValueNative.document<SessionConfigOption[]>("array", {
    options,
    configId,
    value,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function isEffortOption(option: SessionConfigOption, categories: readonly string[]): boolean {
  const native = isEffortOptionNative(option, categories, AGENT_REASONING_EFFORTS);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function reasoningFromConfig(options: SessionConfigOption[], categories: readonly string[]) {
  const native = reasoningFromConfigNative({ options, categories, validEfforts: AGENT_REASONING_EFFORTS });
  if (native === undefined) throw new Error("Native operation is unavailable.");
  const raw = JSON.parse(native) as DynamicRecord & { reasoningEffortWireValues: Record<string, string> };
  return { ...raw, reasoningEffortWireValues: new Map(Object.entries(raw.reasoningEffortWireValues)) };
}
function listsModelsWithoutEfforts(response: SessionSetupResponse, option: ModelOption): boolean {
  return sessionModels(response, EFFORT_CATEGORIES, option).withoutEfforts;
}
function groupedModelOption(response: SessionSetupResponse): ModelOption | null {
  return sessionModels(response).grouped ? (response.configOptions?.find(isModelOption) ?? null) : null;
}
function modelsFromConfig(options: SessionConfigOption[], effortCategories: readonly string[]): AcpModel[] {
  const native = modelsFromConfigNative.document<WireModel[]>("array", {
    options,
    categories: effortCategories,
    validEfforts: AGENT_REASONING_EFFORTS,
  });
  const models = readModels(native);
  if (models) return models;
  throw new Error("Native operation is unavailable.");
}
const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-efforts-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];
const valid: string[] = [...AGENT_REASONING_EFFORTS];

push(results, "normalize-off", normalizeEffortNative("OFF", valid), normalizeEffort("OFF"));
push(results, "normalize-thinking", normalizeEffortNative("thinking", valid), normalizeEffort("thinking"));
push(results, "normalize-bogus", normalizeEffortNative("bogus", valid), normalizeEffort("bogus"));

const wireNative = reasoningEffortWireValuesNative(["Low", "low", "x-high", "bogus"], valid);
push(
  results,
  "wire-values",
  parsed(wireNative),
  Object.fromEntries(reasoningEffortWireValues(["Low", "low", "x-high", "bogus"])),
);
push(
  results,
  "effort-wire-value",
  effortWireValueNative(["Low", "high"], "low", valid),
  effortWireValue([{ value: "Low" }, { value: "high" }], "low"),
);
push(
  results,
  "listed-effort",
  listedEffortNative("low", ["minimal", "high"]),
  listedEffort("low", (level) => ["minimal", "high"].includes(level)),
);

const modelOption: Extract<SessionConfigOption, { type: "select" }> = {
  id: "model",
  name: "Model",
  type: "select",
  category: "model",
  currentValue: "gpt-b",
  options: [
    { value: "gpt-a", name: "GPT A" },
    { value: "gpt-b", name: "GPT B", description: "The B model" },
  ],
};
const thoughtOption: Extract<SessionConfigOption, { type: "select" }> = {
  id: "effort",
  name: "Effort",
  type: "select",
  category: "thought_level",
  currentValue: "Medium",
  options: [
    { value: "Low", name: "Low" },
    { value: "medium", name: "Medium" },
    { value: "x-high", name: "Extra" },
  ],
};
const flagOption: SessionConfigOption = {
  id: "flag",
  name: "Flag",
  type: "boolean",
  currentValue: false,
};
const options = [modelOption, thoughtOption, flagOption];
const categories = ["thought_level"];

push(
  results,
  "with-current-value",
  parsed(withCurrentValueNative({ options, configId: "flag", value: true })),
  withCurrentValue(options, "flag", true),
);
push(
  results,
  "is-effort-option",
  isEffortOptionNative(thoughtOption, categories, valid),
  isEffortOption(thoughtOption, categories),
);
push(results, "select-values", parsed(selectValuesNative(modelOption)), selectValues(modelOption));
push(results, "lists-value", listsValueNative(options, "model", "gpt-b"), listsValue(options, "model", "gpt-b"));

const reasoningRaw = reasoningFromConfig(options, categories);
const reasoningExpected = {
  ...reasoningRaw,
  reasoningEffortWireValues: Object.fromEntries(reasoningRaw.reasoningEffortWireValues),
};
const reasoningNative = reasoningFromConfigNative({ options, categories, validEfforts: valid });
push(
  results,
  "reasoning-from-config",
  reasoningNative === undefined
    ? undefined
    : (() => {
        const raw: DynamicRecord = JSON.parse(reasoningNative);
        return raw;
      })(),
  reasoningExpected,
);

const modelsExpected = modelsFromConfig(options, categories).map((model) => ({
  ...model,
  reasoningEffortWireValues: Object.fromEntries(model.reasoningEffortWireValues),
}));
const modelsNative = modelsFromConfigNative({ options, categories, validEfforts: valid });
push(results, "models-from-config", modelsNative === undefined ? undefined : JSON.parse(modelsNative), modelsExpected);

const response = {
  configOptions: options,
  models: { currentModelId: " gpt-b ", availableModels: [] },
};
push(results, "listed-current-model", listedCurrentModelNative(response), listedCurrentModel(response));

const groupedResponse = {
  configOptions: [modelOption],
  models: {
    availableModels: [
      { modelId: "gpt-a", name: "GPT A" },
      { modelId: "gpt-c", name: "GPT C" },
    ],
  },
};
const listedForGrouped = [
  { id: "gpt-a", hasSupported: false, usesModel: null },
  { id: "gpt-c", hasSupported: false, usesModel: null },
];
push(
  results,
  "grouped-model-option",
  parsed(groupedModelOptionNative({ options: [modelOption], listed: listedForGrouped })),
  groupedModelOption(groupedResponse),
);
push(
  results,
  "lists-without-efforts",
  listsModelsWithoutEffortsNative({ options: [modelOption], listed: listedForGrouped, option: modelOption }),
  listsModelsWithoutEfforts(groupedResponse, modelOption),
);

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
  throw new Error(`${report.failed} acp efforts case(s) differ. See ${join(outDir, "report.json")}`);
}
