import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fallbackModelEntry, fallbackModelIndex, isOlderListing } from "../src/backend/agent/model-catalog";
import {
  compareModelsNative,
  fallbackModelEntryNative,
  fallbackModelIndexNative,
  modelCatalogReadNative,
  thinkingVariantIdNative,
} from "../src/backend/agent/model-catalog-native";
import { FALLBACK_MODELS } from "../src/backend/agent/provider-models";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("agent/model-catalog", () => resolve(import.meta.dirname, "../native/target/release"));

const isOlderListingNative = (
  server: { hidden?: boolean; upgrade?: string; model?: string },
  listed: ReadonlyMap<string, { hidden?: boolean }>,
) =>
  callNative.select("boolean", {
    op: "isOlderListing",
    hidden: server.hidden ?? null,
    upgrade: server.upgrade ?? null,
    model: server.model ?? null,
    listed: [...listed.entries()].map(([id, item]): [string, boolean | null] => [id, item.hidden ?? null]),
  });

const THINKING_VARIANT_SUFFIX = ",thinking";
function compareModels(rankLeft: number, rankRight: number, versionCompare: number): number {
  return compareModelsNative(rankLeft, rankRight, versionCompare) ?? (rankLeft - rankRight || versionCompare);
}

function thinkingVariantId(id: string): string {
  return thinkingVariantIdNative(id) ?? `${id}${THINKING_VARIANT_SUFFIX}`;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "model-catalog-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: Case[] = [
  {
    name: "hidden-server",
    run: () => isOlderListing({ hidden: true, upgrade: "m2", model: "m1" }, new Map([["m2", {}]])),
    native: () => isOlderListingNative({ hidden: true, upgrade: "m2", model: "m1" }, new Map([["m2", {}]])),
  },
  {
    name: "no-upgrade",
    run: () => isOlderListing({ model: "m1" }, new Map([["m2", {}]])),
    native: () => isOlderListingNative({ model: "m1" }, new Map([["m2", {}]])),
  },
  {
    name: "upgrade-is-self",
    run: () => isOlderListing({ model: "m1", upgrade: "m1" }, new Map([["m1", {}]])),
    native: () => isOlderListingNative({ model: "m1", upgrade: "m1" }, new Map([["m1", {}]])),
  },
  {
    name: "replacement-visible",
    run: () => isOlderListing({ model: "m1", upgrade: "m2" }, new Map([["m2", {}]])),
    native: () => isOlderListingNative({ model: "m1", upgrade: "m2" }, new Map([["m2", {}]])),
  },
  {
    name: "replacement-hidden",
    run: () => isOlderListing({ model: "m1", upgrade: "m2" }, new Map([["m2", { hidden: true }]])),
    native: () => isOlderListingNative({ model: "m1", upgrade: "m2" }, new Map([["m2", { hidden: true }]])),
  },
  {
    name: "replacement-missing",
    run: () => isOlderListing({ model: "m1", upgrade: "m9" }, new Map([["m2", {}]])),
    native: () => isOlderListingNative({ model: "m1", upgrade: "m9" }, new Map([["m2", {}]])),
  },
  {
    name: "no-model-no-upgrade",
    run: () => isOlderListing({}, new Map()),
    native: () => isOlderListingNative({}, new Map()),
  },
  {
    name: "fallback-first",
    run: () => fallbackModelIndex("codex", "gpt-6-luna"),
    native: () => fallbackModelIndexNative("codex", "gpt-6-luna", FALLBACK_MODELS),
  },
  {
    name: "fallback-missing",
    run: () => fallbackModelIndex("codex", "definitely-not-a-model-xyz"),
    native: () => fallbackModelIndexNative("codex", "definitely-not-a-model-xyz", FALLBACK_MODELS),
  },
  {
    name: "fallback-wrong-provider",
    run: () => fallbackModelIndex("claude", "gpt-6-luna"),
    native: () => fallbackModelIndexNative("claude", "gpt-6-luna", FALLBACK_MODELS),
  },
  {
    name: "fallback-entry",
    run: () => fallbackModelEntry("codex", "gpt-6-luna"),
    native: () => fallbackModelEntryNative("codex", "gpt-6-luna", FALLBACK_MODELS),
  },
  {
    name: "fallback-entry-missing",
    run: () => fallbackModelEntry("codex", "definitely-not-a-model-xyz"),
    native: () => fallbackModelEntryNative("codex", "definitely-not-a-model-xyz", FALLBACK_MODELS),
  },
  {
    name: "thinking-variant",
    run: () => thinkingVariantId("gpt-6-luna"),
    native: () => thinkingVariantIdNative("gpt-6-luna"),
  },
  {
    name: "compare-rank-diff",
    run: () => compareModels(1, 3, 99),
    native: () => compareModelsNative(1, 3, 99),
  },
  {
    name: "compare-version-tiebreak",
    run: () => compareModels(2, 2, -1),
    native: () => compareModelsNative(2, 2, -1),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const native = entry.native();
  const wired = entry.run();
  const pass = matches(wired, native);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
}
results.push({
  name: "is-older-listing-fixtures",
  pass:
    isOlderListing({ hidden: true, upgrade: "m2", model: "m1" }, new Map([["m2", {}]])) === true &&
    isOlderListing({ model: "m1", upgrade: "m1" }, new Map([["m1", {}]])) === false &&
    isOlderListing({ model: "m1", upgrade: "m2" }, new Map([["m2", {}]])) === true &&
    isOlderListing({ model: "m1", upgrade: "m2" }, new Map([["m2", { hidden: true }]])) === false &&
    isOlderListing({ model: "m1", upgrade: "m9" }, new Map([["m2", {}]])) === false,
  nativeUsed: true,
});

{
  const normalized = modelCatalogReadNative({
    provider: "codex",
    providerLabel: "Codex",
    fallbacks: FALLBACK_MODELS,
    ownOrder: true,
    thinkingVariantFirst: false,
    keyModels: [],
    servers: [
      {
        model: "gpt-6-luna",
        displayName: "GPT-6 Luna",
        supportedEfforts: ["low", "medium", "bogus"],
        defaultReasoningEffort: "high",
        reasoningEffortConfigurable: null,
        hidden: null,
        upgrade: null,
        extra: { fastServiceTier: "priority" },
      },
      {
        model: "custom-old",
        displayName: "Custom Old",
        supportedEfforts: [],
        defaultReasoningEffort: "bogus",
        reasoningEffortConfigurable: false,
        hidden: true,
        upgrade: null,
        extra: null,
      },
    ],
  });
  const expected = [
    {
      provider: "codex",
      id: "gpt-6-luna",
      name: "GPT-6 Luna",
      description: "Fast and efficient for everyday agent work.",
      defaultReasoningEffort: "high",
      supportedReasoningEfforts: ["low", "medium"],
      fastServiceTier: "priority",
    },
    {
      provider: "codex",
      id: "custom-old",
      name: "Custom Old",
      description: "Codex model discovered from the local CLI.",
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: ["medium"],
      reasoningEffortConfigurable: false,
      listing: "older",
    },
  ];
  results.push({
    name: "read:normalize-server-models",
    pass: matches(normalized?.models, expected) && normalized?.listed === 2,
    nativeUsed: normalized !== undefined,
  });

  const named = modelCatalogReadNative({
    provider: "claude",
    providerLabel: "Claude",
    fallbacks: FALLBACK_MODELS,
    ownOrder: true,
    thinkingVariantFirst: false,
    keyModels: [],
    servers: [
      {
        model: "custom-name",
        displayName: "Display Name",
        nameOverride: "Override Name",
        supportedEfforts: [],
        defaultReasoningEffort: null,
        extra: null,
      },
    ],
  });
  results.push({
    name: "read:name-override-precedence",
    pass: named?.models[0]?.name === "Override Name" && named.listed === 1,
    nativeUsed: named !== undefined,
  });

  const keyed = modelCatalogReadNative({
    provider: "codex",
    providerLabel: "Codex",
    fallbacks: FALLBACK_MODELS,
    ownOrder: true,
    thinkingVariantFirst: false,
    keyModels: [
      { id: "gpt-6-luna", name: "Ignored Server Model", reasoning: true },
      { id: "api-key-model", name: "Key Model", reasoning: false },
      { id: "api-key-thinking", name: "Thinking Key", reasoning: true },
    ],
    servers: [
      {
        model: "gpt-6-luna",
        displayName: "GPT-6 Luna",
        supportedEfforts: [],
        defaultReasoningEffort: null,
        extra: null,
      },
    ],
  });
  const keyedExpected = [
    {
      provider: "codex",
      id: "gpt-6-luna",
      name: "GPT-6 Luna",
      description: "Fast and efficient for everyday agent work.",
      defaultReasoningEffort: "low",
      supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
    },
    {
      provider: "codex",
      id: "api-key-model",
      name: "Key Model",
      description: "Codex model that the API key can use.",
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: ["medium"],
      reasoningEffortConfigurable: false,
    },
    {
      provider: "codex",
      id: "api-key-thinking",
      name: "Thinking Key",
      description: "Codex model that the API key can use.",
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: ["low", "medium", "high"],
    },
  ];
  results.push({
    name: "read:key-models-merge",
    pass: matches(keyed?.models, keyedExpected) && keyed?.listed === 1,
    nativeUsed: keyed !== undefined,
  });

  const ordered = modelCatalogReadNative({
    provider: "codex",
    providerLabel: "Codex",
    fallbacks: FALLBACK_MODELS,
    ownOrder: false,
    thinkingVariantFirst: true,
    keyModels: [],
    servers: [
      { model: "gpt-1", displayName: "GPT-1", supportedEfforts: [], defaultReasoningEffort: null, extra: null },
      { model: "gpt-2", displayName: "GPT-2", supportedEfforts: [], defaultReasoningEffort: null, extra: null },
      {
        model: "gpt-2,thinking",
        displayName: "GPT-2 Thinking",
        supportedEfforts: [],
        defaultReasoningEffort: null,
        extra: null,
      },
    ],
  });
  results.push({
    name: "read:sort-and-thinking-variant-order",
    pass:
      ordered !== undefined &&
      matches(
        ordered.models.map((model) => model.id),
        ["gpt-2,thinking", "gpt-2", "gpt-1"],
      ) &&
      ordered.listed === 3,
    nativeUsed: ordered !== undefined,
  });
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
  throw new Error(`${report.failed} model-catalog-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
