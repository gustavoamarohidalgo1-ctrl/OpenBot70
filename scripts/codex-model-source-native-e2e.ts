import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_MODEL_SERVERS,
  PROVIDER_MODEL_SOURCE_NAME_LIMIT,
  type ProviderModelSource,
} from "@openbot/contracts/ipc";
import {
  codexKeepsHostedWebSearch,
  codexModelSource,
  codexRoutesToOpenai,
  codexWebSearchChosen,
} from "../src/backend/agent/codex-model-source";
import {
  BUILT_IN_NAMES,
  callNative,
  codexKeepsHostedWebSearchNative,
  codexRoutesToAzureNative,
  codexRoutesToOpenaiNative,
  codexWebSearchChosenNative,
  VARIABLE_PROVIDER,
} from "../src/backend/agent/codex-model-source-native";

function codexModelSourceNative(config: unknown): ProviderModelSource | null | undefined {
  const result = callNative.api.codexModelSource(
    config,
    PROVIDER_MODEL_SOURCE_NAME_LIMIT,
    BUILT_IN_NAMES,
    VARIABLE_PROVIDER,
  );
  if (result === undefined) return undefined;
  if (result.kind === "none") return null;
  if (result.kind === "catalog") return { kind: "catalog" };
  if (result.kind === "provider" && typeof result.name === "string") return { kind: "provider", name: result.name };
  return undefined;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "codex-model-source-native-e2e");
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

interface SourceCase {
  readonly name: string;
  readonly config: unknown;
  readonly expected: ProviderModelSource | null;
  readonly nativeExpected: boolean;
}

const [builtinEntry] = Object.entries(DEFAULT_MODEL_SERVERS);
const builtinId = builtinEntry?.[0] ?? "unknown";
const builtinName = builtinEntry?.[1].name ?? builtinId;

const sourceCases: SourceCase[] = [
  { name: "empty-config", expected: null, config: {}, nativeExpected: true },
  {
    name: "catalog-present",
    expected: { kind: "catalog" },
    config: { model_catalog_json: "/tmp/cat.json" },
    nativeExpected: true,
  },
  { name: "catalog-blank", expected: null, config: { model_catalog_json: "  " }, nativeExpected: true },
  {
    name: "openai-with-catalog",
    expected: { kind: "catalog" },
    config: { model_provider: "openai", model_catalog_json: "x" },
    nativeExpected: true,
  },
  {
    name: "variable-with-catalog",
    expected: { kind: "catalog" },
    config: { model_provider: "openbot_environment", model_catalog_json: "x" },
    nativeExpected: true,
  },
  {
    name: "variable-no-catalog",
    expected: null,
    config: { model_provider: "openbot_environment" },
    nativeExpected: true,
  },
  {
    name: "custom-provider-name",
    expected: { kind: "provider", name: "My Provider" },
    config: { model_provider: "custom", model_providers: { custom: { name: "My Provider" } } },
    nativeExpected: true,
  },
  {
    name: "custom-provider-blank-name",
    expected: { kind: "provider", name: "custom" },
    config: { model_provider: "custom", model_providers: { custom: { name: "  " } } },
    nativeExpected: true,
  },
  {
    name: "builtin-provider-name",
    expected: { kind: "provider", name: builtinName },
    config: { model_provider: builtinId },
    nativeExpected: true,
  },
  {
    name: "name-sliced",
    expected: { kind: "provider", name: "n".repeat(PROVIDER_MODEL_SOURCE_NAME_LIMIT) },
    config: { model_provider: "custom", model_providers: { custom: { name: "n".repeat(100) } } },
    nativeExpected: true,
  },
  {
    name: "provider-id-trimmed",
    expected: { kind: "provider", name: "Trimmed" },
    config: { model_provider: "  custom  ", model_providers: { custom: { name: "Trimmed" } } },
    nativeExpected: true,
  },
  { name: "null-config", expected: null, config: null, nativeExpected: true },
  { name: "string-config", expected: null, config: "junk", nativeExpected: true },
  {
    name: "nonascii-name-fallback",
    expected: { kind: "provider", name: "café provider" },
    config: { model_provider: "custom", model_providers: { custom: { name: "café provider" } } },
    nativeExpected: false,
  },
];

for (const entry of sourceCases) {
  const expected = entry.expected;
  const native = codexModelSourceNative(entry.config);
  record(
    `source:${entry.name}`,
    same(codexModelSource(entry.config), expected) &&
      (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}
record("source:builtin-name-oracle", builtinName.length > 0, true);

const boolCases: Array<{
  readonly group: string;
  readonly name: string;
  readonly config: unknown;
  readonly run?: (config: unknown) => boolean;
  readonly expected: boolean;
  readonly native: (config: unknown) => boolean | undefined;
  readonly nativeExpected: boolean;
}> = [
  // codexRoutesToOpenai
  {
    group: "openai",
    name: "default-missing-base",
    expected: true,
    config: {},
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "api-host",
    expected: true,
    config: { openai_base_url: "https://api.openai.com/v1" },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "http-not-https",
    expected: false,
    config: { openai_base_url: "http://api.openai.com" },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "other-host",
    expected: false,
    config: { openai_base_url: "https://example.com" },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "port-ignored",
    expected: true,
    config: { openai_base_url: "https://api.openai.com:8443/v1" },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "userinfo-ignored",
    expected: true,
    config: { openai_base_url: "https://user@api.openai.com/v1" },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "uppercase-scheme-host",
    expected: true,
    config: { openai_base_url: "HTTPS://API.OPENAI.COM/v1" },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "chatgpt-host",
    expected: true,
    config: { openai_base_url: "https://chatgpt.com/backend" },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "custom-provider-base",
    expected: true,
    config: { model_provider: "custom", model_providers: { custom: { base_url: "https://api.openai.com" } } },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "custom-provider-absent",
    expected: false,
    config: { model_provider: "custom", model_providers: {} },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "custom-provider-no-base",
    expected: true,
    config: { model_provider: "custom", model_providers: { custom: {} } },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "invalid-url",
    expected: false,
    config: { openai_base_url: "not a url" },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: true,
  },
  {
    group: "openai",
    name: "nonascii-fallback",
    expected: true,
    config: { openai_base_url: "https://api.openai.com/café" },
    run: codexRoutesToOpenai,
    native: codexRoutesToOpenaiNative,
    nativeExpected: false,
  },
  // codexRoutesToAzure
  {
    group: "azure",
    name: "azure-name",
    expected: true,
    config: { model_provider: "az", model_providers: { az: { name: "Azure" } } },
    native: codexRoutesToAzureNative,
    nativeExpected: true,
  },
  {
    group: "azure",
    name: "azure-marker",
    expected: true,
    config: {
      model_provider: "az",
      model_providers: { az: { name: "Corp", base_url: "https://x.openai.azure.com/" } },
    },
    native: codexRoutesToAzureNative,
    nativeExpected: true,
  },
  {
    group: "azure",
    name: "azure-windows-marker",
    expected: true,
    config: { openai_base_url: "https://res.windows.net/openai" },
    native: codexRoutesToAzureNative,
    nativeExpected: true,
  },
  {
    group: "azure",
    name: "no-match",
    expected: false,
    config: { model_provider: "az" },
    native: codexRoutesToAzureNative,
    nativeExpected: true,
  },
  {
    group: "azure",
    name: "null-config",
    expected: false,
    config: null,
    native: codexRoutesToAzureNative,
    nativeExpected: true,
  },
  // codexWebSearchChosen
  {
    group: "websearch",
    name: "string-value",
    expected: true,
    config: { web_search: "live" },
    run: codexWebSearchChosen,
    native: codexWebSearchChosenNative,
    nativeExpected: true,
  },
  {
    group: "websearch",
    name: "empty-string-value",
    expected: true,
    config: { web_search: "" },
    run: codexWebSearchChosen,
    native: codexWebSearchChosenNative,
    nativeExpected: true,
  },
  {
    group: "websearch",
    name: "numeric-value",
    expected: false,
    config: { web_search: 5 },
    run: codexWebSearchChosen,
    native: codexWebSearchChosenNative,
    nativeExpected: true,
  },
  {
    group: "websearch",
    name: "feature-request",
    expected: true,
    config: { features: { web_search_request: true } },
    run: codexWebSearchChosen,
    native: codexWebSearchChosenNative,
    nativeExpected: true,
  },
  {
    group: "websearch",
    name: "feature-cached",
    expected: true,
    config: { features: { web_search_cached: true } },
    run: codexWebSearchChosen,
    native: codexWebSearchChosenNative,
    nativeExpected: true,
  },
  {
    group: "websearch",
    name: "feature-false",
    expected: false,
    config: { features: { web_search_request: false } },
    run: codexWebSearchChosen,
    native: codexWebSearchChosenNative,
    nativeExpected: true,
  },
  {
    group: "websearch",
    name: "features-junk",
    expected: false,
    config: { features: "junk" },
    run: codexWebSearchChosen,
    native: codexWebSearchChosenNative,
    nativeExpected: true,
  },
  {
    group: "websearch",
    name: "empty-config",
    expected: false,
    config: {},
    run: codexWebSearchChosen,
    native: codexWebSearchChosenNative,
    nativeExpected: true,
  },
  // codexKeepsHostedWebSearch
  {
    group: "keeps",
    name: "empty-config-openai-default",
    expected: true,
    config: {},
    run: codexKeepsHostedWebSearch,
    native: codexKeepsHostedWebSearchNative,
    nativeExpected: true,
  },
  {
    group: "keeps",
    name: "custom-absent-all-false",
    expected: false,
    config: { model_provider: "custom" },
    run: codexKeepsHostedWebSearch,
    native: codexKeepsHostedWebSearchNative,
    nativeExpected: true,
  },
  {
    group: "keeps",
    name: "azure-marker-keeps",
    expected: true,
    config: { model_provider: "az", model_providers: { az: { base_url: "https://x.azurefd.net/" } } },
    run: codexKeepsHostedWebSearch,
    native: codexKeepsHostedWebSearchNative,
    nativeExpected: true,
  },
  {
    group: "keeps",
    name: "websearch-feature-keeps",
    expected: true,
    config: { model_provider: "custom", features: { web_search_cached: true } },
    run: codexKeepsHostedWebSearch,
    native: codexKeepsHostedWebSearchNative,
    nativeExpected: true,
  },
];

for (const entry of boolCases) {
  const expected = entry.expected;
  const native = entry.native(entry.config);
  record(
    `${entry.group}:${entry.name}`,
    (!entry.run || entry.run(entry.config) === expected) &&
      (entry.nativeExpected ? native === expected : native === undefined),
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
  throw new Error(`${report.failed} codex model source case(s) differ. See ${join(outDir, "report.json")}`);
}
