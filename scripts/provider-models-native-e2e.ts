import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { AgentModelOption } from "@openbot/contracts/ipc";
import {
  claudeModelName,
  compareModelVersions,
  modelDisplayName,
  newestOfFamily,
  PREFERRED_MODEL_ORDER,
  serviceTierFields,
  thinkingVariantsFirst,
} from "../src/backend/agent/provider-models";
import {
  callNative,
  type ProviderModelEntryNative,
  providerModelDisplayNameNative,
  operations as providerModelsOps,
  providerServiceTiersNative,
} from "../src/backend/agent/provider-models-native";

function providerModelRankNative(
  isFree: boolean,
  place: number,
  recommended: number,
  idLower: string,
): number | undefined {
  if (typeof isFree !== "boolean" || typeof idLower !== "string") return undefined;
  if (!Number.isSafeInteger(place) || !Number.isSafeInteger(recommended) || recommended < 0) return undefined;
  const result = callNative({ op: "modelRank", isFree, place, recommended, id: idLower });
  return typeof result?.rank === "number" && Number.isSafeInteger(result.rank) && result.rank >= 0
    ? result.rank
    : undefined;
}

function providerNewestOfFamilyNative(
  models: readonly ProviderModelEntryNative[],
  modelId: string,
): number | undefined {
  if (typeof modelId !== "string" || !Array.isArray(models)) return undefined;
  for (const model of models) {
    if (typeof model.id !== "string" || typeof model.name !== "string") return undefined;
  }
  const result = callNative({ op: "newestOfFamily", models, modelId });
  return typeof result?.index === "number" && Number.isSafeInteger(result.index) && result.index >= -1
    ? result.index
    : undefined;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-models-native-e2e");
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

function makeModel(id: string, name?: string): AgentModelOption {
  return {
    provider: "opencode",
    id,
    name: name ?? id,
    description: "",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["medium"],
  };
}

record("display:custom-limit", providerModelDisplayNameNative("123456789", 5) === "12345", true);
record("display:short", providerModelDisplayNameNative("short", 160) === "short", true);
record("display:wired-limit", modelDisplayName("x".repeat(200)).length === INPUT_LIMITS.modelName, true);

record(
  "thinking:pairs-first",
  JSON.stringify(providerModelsOps.providerThinkingOrderNative(["a", "a,thinking", "b", "b,thinking", "c"])) ===
    JSON.stringify(["a,thinking", "a", "b,thinking", "b", "c"]),
  true,
);
record(
  "thinking:missing-variant",
  JSON.stringify(providerModelsOps.providerThinkingOrderNative(["x", "y"])) === '["x","y"]',
  true,
);
record(
  "thinking:thinking-listed-first",
  JSON.stringify(providerModelsOps.providerThinkingOrderNative(["a,thinking", "a"])) === '["a,thinking","a"]',
  true,
);
record(
  "thinking:duplicates-placed-once",
  JSON.stringify(providerModelsOps.providerThinkingOrderNative(["a", "a", "a,thinking"])) ===
    JSON.stringify(["a,thinking", "a"]),
  true,
);
record(
  "thinking:wired",
  JSON.stringify(thinkingVariantsFirst([makeModel("a"), makeModel("a,thinking")]).map((model) => model.id)) ===
    '["a,thinking","a"]',
  true,
);

record("rank:free-place0", providerModelRankNative(true, 0, 3, "opencode/beam-free") === 0, true);
record("rank:free-place2", providerModelRankNative(true, 2, 3, "opencode/glm-5.3-flash-free") === 2, true);
record("rank:free-unlisted", providerModelRankNative(true, -1, 3, "custom/free-model") === 3, true);
record("rank:paid-opencode", providerModelRankNative(false, -1, 3, "opencode/paid-model") === 4, true);
record("rank:paid-opencode-go", providerModelRankNative(false, -1, 3, "opencode-go/paid-model") === 4, true);
record("rank:paid-other", providerModelRankNative(false, -1, 3, "anthropic/claude-x") === 5, true);
{
  const rankOf = PREFERRED_MODEL_ORDER.get("opencode");
  record("rank:wired-beam", rankOf?.(makeModel("opencode/beam-free", "Beam Free")) === 0, true);
  record("rank:wired-big-pickle", rankOf?.(makeModel("opencode/big-pickle", "Big Pickle")) === 1, true);
  record("rank:wired-custom-free", rankOf?.(makeModel("custom/free-model", "Something Free")) === 3, true);
  record("rank:wired-paid", rankOf?.(makeModel("opencode/paid-model", "Paid")) === 4, true);
}

function compareIs(left: string, right: string, expected: number): boolean {
  return providerModelsOps.providerCompareVersionsNative(left, right) === expected;
}

record("compare:higher-right", compareIs("Model 2", "Model 10", 8), true);
record("compare:higher-left", compareIs("Model 10", "Model 2", -8), true);
record("compare:dotted", compareIs("Model 1.2.3", "Model 1.2.10", 7), true);
record("compare:equal-padding", compareIs("Model 1.2", "Model 1.2.0", 0), true);
record("compare:left-missing", compareIs("NoVersion", "Model 3", 1), true);
record("compare:right-missing", compareIs("Model 3", "NoVersion", -1), true);
record("compare:both-missing", compareIs("Alpha", "Beta", 0), true);
record("compare:suffix-blocked", compareIs("Model 4k", "Model 3", 1), true);
record("compare:suffix-word-boundary", compareIs("Model 4K-Pro", "Model 3", 1), true);
record("compare:suffix-not-boundary", compareIs("Model 4k9", "Model 9", 5), true);
record("compare:embedded", compareIs("gpt-5.4-mini", "gpt-5.10-mini", 6), true);
record("compare:attached-number", compareIs("model1.2.3", "model1.2.10", 7), true);
record("compare:wired", compareModelVersions(makeModel("a", "Model 2"), makeModel("b", "Model 10")) === 8, true);

{
  const models = [
    makeModel("gpt-5.4", "GPT-5.4"),
    makeModel("gpt-5.10", "GPT-5.10"),
    makeModel("gpt-5.4-pro", "GPT-5.4 Pro"),
    makeModel("claude-sonnet-4-5", "Claude Sonnet 4.5"),
  ];
  record("newest:highest-version-index", providerNewestOfFamilyNative(models, "gpt-5.4") === 1, true);
  record("newest:wired", newestOfFamily(models, "gpt-5.4")?.id === "gpt-5.10", true);
  const variantModels = [makeModel("gpt-5.4", "GPT 5.4"), makeModel("gpt-5.4-high", "GPT 5.4")];
  record("newest:variant-preferred", newestOfFamily(variantModels, "gpt-5-high")?.id === "gpt-5.4-high", true);
  const windowModels = [makeModel("model-x[1m]", "Model X 2"), makeModel("model-x[200k]", "Model X 3")];
  record("newest:window-family", newestOfFamily(windowModels, "model-x[1m]")?.id === "model-x[1m]", true);
  record("newest:no-family-index", providerNewestOfFamilyNative(models, "123") === -1, true);
  record("newest:no-family-wired", newestOfFamily(models, "123") === null, true);
}

record("claude:plain", providerModelsOps.providerClaudeNameNative("claude-sonnet-4-5") === "Claude Sonnet 4.5", true);
record(
  "claude:variant",
  providerModelsOps.providerClaudeNameNative("claude-sonnet-4-5[1m]") === "Claude Sonnet 4.5 (1M context)",
  true,
);
record(
  "claude:dated-filtered",
  providerModelsOps.providerClaudeNameNative("claude-opus-4-1-20250805") === "Claude Opus 4.1",
  true,
);
record(
  "claude:number-family-null",
  providerModelsOps.providerClaudeNameNative("claude-3-5-sonnet-20241022") === null,
  true,
);
record("claude:other-provider-null", providerModelsOps.providerClaudeNameNative("gpt-5") === null, true);
record("claude:no-version-null", providerModelsOps.providerClaudeNameNative("claude-sonnet") === null, true);
record("claude:bad-version-null", providerModelsOps.providerClaudeNameNative("claude-sonnet-4-x") === null, true);
record(
  "claude:uppercase-input",
  providerModelsOps.providerClaudeNameNative("CLAUDE-Sonnet-4-5") === "Claude Sonnet 4.5",
  true,
);
record("claude:wired", claudeModelName("claude-sonnet-4-5[1m]") === "Claude Sonnet 4.5 (1M context)", true);

record(
  "tiers:named-both",
  JSON.stringify(
    providerServiceTiersNative({
      namedFast: "tier-fast-1",
      hasFast: false,
      namedUltrafast: "tier-ultra-1",
      limit: 100,
    }),
  ) === '{"fast":"tier-fast-1","ultrafast":"tier-ultra-1"}',
  true,
);
record(
  "tiers:listed-fast",
  JSON.stringify(providerServiceTiersNative({ namedFast: null, hasFast: true, namedUltrafast: null, limit: 100 })) ===
    '{"fast":"fast","ultrafast":null}',
  true,
);
record(
  "tiers:none",
  JSON.stringify(providerServiceTiersNative({ namedFast: null, hasFast: false, namedUltrafast: null, limit: 100 })) ===
    '{"fast":null,"ultrafast":null}',
  true,
);
record(
  "tiers:fast-too-long-clears",
  JSON.stringify(
    providerServiceTiersNative({ namedFast: "toolongvalue", hasFast: false, namedUltrafast: "ultra", limit: 4 }),
  ) === '{"fast":null,"ultrafast":null}',
  true,
);
record(
  "tiers:ultra-too-long-dropped",
  JSON.stringify(
    providerServiceTiersNative({ namedFast: "fast1", hasFast: false, namedUltrafast: "ultra-toolong", limit: 6 }),
  ) === '{"fast":"fast1","ultrafast":null}',
  true,
);
record(
  "tiers:wired-named",
  JSON.stringify(
    serviceTierFields({
      serviceTiers: [
        { id: "tier-fast", name: " Fast " },
        { id: "tier-ultra", name: "ULTRAFAST" },
      ],
      additionalSpeedTiers: [],
    }),
  ) === '{"fastServiceTier":"tier-fast","ultrafastServiceTier":"tier-ultra"}',
  true,
);
record(
  "tiers:wired-listed-fast",
  JSON.stringify(serviceTierFields({ additionalSpeedTiers: ["fast"] })) === '{"fastServiceTier":"fast"}',
  true,
);
record(
  "tiers:wired-over-limit",
  JSON.stringify(
    serviceTierFields({ serviceTiers: [{ id: "t".repeat(INPUT_LIMITS.serviceTier + 1), name: "fast" }] }),
  ) === "{}",
  true,
);

record("nonascii:display-fallback", providerModelDisplayNameNative("café", 10) === undefined, false);
record(
  "nonascii:compare-fallback",
  providerModelsOps.providerCompareVersionsNative("café 2", "Model 3") === undefined,
  false,
);
record("nonascii:wired-claude-null", claudeModelName("claude-sonné-4") === null, false);

process.env.OPENBOT_PROVIDER_MODELS_DISABLED = "1";
record("disabled-env:facade-undefined", providerModelDisplayNameNative("abc", 2) === undefined, false);
record("disabled-env:wired-display", modelDisplayName("abcdef").length === 6, false);
record(
  "disabled-env:wired-thinking",
  JSON.stringify(thinkingVariantsFirst([makeModel("a"), makeModel("a,thinking")]).map((model) => model.id)) ===
    '["a,thinking","a"]',
  false,
);
delete process.env.OPENBOT_PROVIDER_MODELS_DISABLED;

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
  throw new Error(`${report.failed} provider models case(s) differ. See ${join(outDir, "report.json")}`);
}
