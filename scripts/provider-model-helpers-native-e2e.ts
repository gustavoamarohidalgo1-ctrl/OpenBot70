import { mkdirSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { defaultProviderModel } from "@openbot/contracts/ipc";
import { matchingSourceKeys, sourceText } from "@openbot/i18n/source";
import { asSentence, listedAccountId, providerFailedText } from "../src/backend/agent/model-tools";
import { operations as modelToolsOps } from "../src/backend/agent/model-tools-native";
import { providerLabel } from "../src/backend/agent/thread-items";
import type { AgentProvider } from "../src/backend/agent-client";
import { isPublicAddress } from "../src/backend/network-address";
import { antigravityAppDataDir, codexVariableOverrides, isKeyAccountSupport } from "../src/backend/provider-drivers";
import { claudeFallbackApiKeyNative, operations as providerDriversOps } from "../src/backend/provider-drivers-native";
import { shortenDiagnostic } from "../src/backend/stderr-diagnostics";

function isLocalModelServer(baseUrl: string): boolean {
  const host = URL.parse(baseUrl)?.hostname.toLowerCase() ?? "";
  const native = providerDriversOps.isLocalModelServerNative.from(
    host,
    isIP(host.replace(/^\[|\]$/gu, "")) > 0,
    isPublicAddress(host),
  );
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function emptyCatalogMessage(provider: AgentProvider): string {
  const native = modelToolsOps.emptyCatalogMessageNative(provider, providerLabel(provider));
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function claudeSignInFailure(output: string): string | null {
  const native = providerDriversOps.claudeSignInFailureNative(output, sourceText("error.provider.claudeLoginNotSaved"));

  if (native !== undefined) return native;
  return /couldn.t save your login/iu.test(output) ? sourceText("error.provider.claudeLoginNotSaved") : null;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-model-helpers-native-e2e");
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

push(results, "is-key-support-true", providerDriversOps.isKeyAccountSupportNative({ keyEnvironment: "X_KEY" }), true);
push(results, "key-account-callback", isKeyAccountSupport({ keyEnvironment: () => ({}) }), true);
push(results, "no-key-account", isKeyAccountSupport(undefined), false);
const loginFailure = sourceText("error.provider.claudeLoginNotSaved");
push(
  results,
  "curly-apostrophe",
  providerDriversOps.claudeSignInFailureNative("Couldn’t save your login", loginFailure),
  loginFailure,
);
push(
  results,
  "unicode-wildcard",
  providerDriversOps.claudeSignInFailureNative("couldnİt save your login", loginFailure),
  loginFailure,
);
push(
  results,
  "unicode-case-fold",
  providerDriversOps.claudeSignInFailureNative("couldn't ſave your login", loginFailure),
  loginFailure,
);
push(
  results,
  "unicode-separator",
  providerDriversOps.claudeSignInFailureNative("couldn\u2028t save your login", loginFailure),
  null,
);
push(
  results,
  "line-break",
  providerDriversOps.claudeSignInFailureNative("couldn\nt save your login", loginFailure),
  null,
);
push(
  results,
  "claude-sign-in-failure",
  providerDriversOps.claudeSignInFailureNative(
    "error: couldn't save your login data",
    sourceText("error.provider.claudeLoginNotSaved"),
  ),
  claudeSignInFailure("error: couldn't save your login data"),
);
push(results, "opencode-env", parsed(providerDriversOps.opencodeEnvNative("managed")), {
  OPENCODE_DISABLE_AUTOUPDATE: "1",
});
push(
  results,
  "antigravity-app-data-dir",
  providerDriversOps.antigravityAppDataDirNative("/home/u/.gemini"),
  antigravityAppDataDir({ GEMINI_HOME: "/home/u/.gemini" }),
);
push(
  results,
  "antigravity-temp",
  parsed(providerDriversOps.antigravityTempNative({ providerTempDirectory: "/tmp/pt", availableDiskBytes: 12345 })),
  { root: "/tmp/pt/antigravity", availableDiskBytes: 12345 },
);
push(
  results,
  "codex-variable-overrides",
  parsed(
    providerDriversOps.codexVariableOverridesNative(
      { OPENAI_BASE_URL: "https://api.example.com/v1/", OPENAI_API_KEY: "k" },
      "openbot_environment",
    ),
  ),
  codexVariableOverrides({ OPENAI_BASE_URL: "https://api.example.com/v1/", OPENAI_API_KEY: "k" }),
);
push(
  results,
  "claude-provider-variables",
  parsed(
    providerDriversOps.claudeProviderVariablesNative({
      variables: { ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "t" },
      accountUsesKey: true,
    }),
  ),
  { ANTHROPIC_API_KEY: "k" },
);
push(
  results,
  "claude-fallback-key",
  claudeFallbackApiKeyNative({ hasAccountEnvironment: false, variables: {}, apiKey: "the-key" }),
  "the-key",
);
push(results, "steering-fields", parsed(providerDriversOps.steeringFieldsNative({ steersTurns: true })), {
  steersTurns: true,
});
push(results, "pi-cache-environment", parsed(providerDriversOps.piCacheEnvironmentNative(true)), {
  PI_CACHE_RETENTION: "long",
});
const localUrl = "http://ollama.local:11434";
const localHost = URL.parse(localUrl)?.hostname.toLowerCase() ?? "";
push(
  results,
  "is-local-model-server",
  providerDriversOps.isLocalModelServerNative({
    host: localHost,
    isIp: isIP(localHost.replace(/^\[|\]$/gu, "")) > 0,
    isPublic: isPublicAddress(localHost),
  }),
  isLocalModelServer(localUrl),
);

const models = [
  { id: "gpt-a", provider: "openai", name: "GPT A" },
  { id: "claude-x", provider: "claude", name: "Claude X" },
];
push(
  results,
  "provider-default",
  parsed(
    modelToolsOps.providerDefaultNative({
      provider: "claude",
      defaultModelId: defaultProviderModel("claude"),
      models,
    }),
  ),
  { id: "claude-x", provider: "claude", name: "Claude X" },
);
push(
  results,
  "tool-model",
  parsed(modelToolsOps.toolModelNative({ id: "m1", name: "Model", reasoningEffortConfigurable: false })),
  {
    id: "m1",
    name: "Model",
  },
);
push(
  results,
  "provider-not-ready",
  modelToolsOps.providerNotReadyTextNative({
    kind: null,
    off: false,
    state: "sign-in-required",
    message: null,
    failedText: "failed text",
    signInText: sourceText("error.agent.modelProviderSignInRequired", { model: "m1", provider: "Claude" }),
    notInstalledText: sourceText("error.agent.modelProviderNotInstalled", { model: "m1", provider: "Claude" }),
    outdatedText: sourceText("error.agent.modelProviderOutdated", { model: "m1", provider: "Claude" }),
    notConnectedText: sourceText("error.agent.modelProviderNotConnected", { model: "m1", provider: "Claude" }),
  }),
  sourceText("error.agent.modelProviderSignInRequired", { model: "m1", provider: "Claude" }),
);
const failMessage = "boom happened";
const failDetail = shortenDiagnostic(failMessage);
push(
  results,
  "provider-failed-text",
  modelToolsOps.providerFailedTextNative({
    detail: failDetail,
    hasSourceKeys: matchingSourceKeys(failMessage).length > 0,
    failedText: sourceText("error.agent.modelProviderFailed", { model: "m1", provider: "Claude", detail: failDetail }),
    failedCheckText: sourceText("error.agent.modelProviderFailedCheck", {
      model: "m1",
      provider: "Claude",
      detail: failDetail,
    }),
  }),
  providerFailedText("m1", "Claude", failMessage),
);
push(results, "as-sentence", modelToolsOps.asSentenceNative("hello world"), asSentence("hello world"));
push(
  results,
  "empty-catalog-muse",
  modelToolsOps.emptyCatalogMessageNative("muse", "Muse"),
  emptyCatalogMessage("muse"),
);
push(
  results,
  "turned-off-models",
  parsed(
    modelToolsOps.turnedOffModelsNative({
      providerLabel: providerLabel("codex"),
      offIds: ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9"],
      fixIn: "Server settings > Providers",
      limit: 8,
    }),
  ),
  {
    models: ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"],
    omittedModels: 1,
    reason: `These models are turned off, so the model picker does not show them. An admin turns them on in Server settings > Providers > ${providerLabel("codex")} > Models.`,
  },
);
const ownModels = [
  { id: "a", provider: "claude", name: "A" },
  { id: "b", provider: "claude", name: "B" },
  { id: "c", provider: "claude", name: "C" },
  { id: "d", provider: "claude", name: "D" },
  { id: "e", provider: "claude", name: "E" },
  { id: "f", provider: "claude", name: "F" },
  { id: "g", provider: "claude", name: "G" },
  { id: "h", provider: "claude", name: "H" },
  { id: "i", provider: "claude", name: "I" },
  { id: "j", provider: "claude", name: "J" },
];
push(results, "short-list", parsed(modelToolsOps.shortListNative({ own: ownModels, pinnedIds: ["j"], limit: 8 })), [
  { id: "a", provider: "claude", name: "A" },
  { id: "b", provider: "claude", name: "B" },
  { id: "c", provider: "claude", name: "C" },
  { id: "d", provider: "claude", name: "D" },
  { id: "e", provider: "claude", name: "E" },
  { id: "f", provider: "claude", name: "F" },
  { id: "g", provider: "claude", name: "G" },
  { id: "j", provider: "claude", name: "J" },
]);
push(results, "matches-query", modelToolsOps.matchesQueryNative("gpt-a", "GPT Alpha", ["gpt", "alp"]), true);
push(
  results,
  "listed-account-id",
  modelToolsOps.listedAccountIdNative({
    provider: "codex",
    accountId: "acct-1",
    apiKeyAccountId: "api-key-account",
    defaultAccountId: "default",
    rows: null,
  }),
  listedAccountId("codex", "acct-1", undefined),
);
push(results, "own-provider-first", parsed(modelToolsOps.ownProviderFirstNative("claude", models)), [
  { id: "claude-x", provider: "claude", name: "Claude X" },
  { id: "gpt-a", provider: "openai", name: "GPT A" },
]);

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
  throw new Error(`${report.failed} provider/model helper case(s) differ. See ${join(outDir, "report.json")}`);
}
