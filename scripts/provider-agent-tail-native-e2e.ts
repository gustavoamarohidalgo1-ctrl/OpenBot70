import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as agentServiceOps } from "../src/backend/agent-service-native";
import { operations as providerDriversOps } from "../src/backend/provider-drivers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-agent-tail-native-e2e");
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

push(
  results,
  "token-file",
  providerDriversOps.tokenFileNative("/home/u/.gemini/antigravity-acp", "oauth_creds.json"),
  "/home/u/.gemini/antigravity-acp/oauth_creds.json",
);
push(results, "uses-saved-key", providerDriversOps.usesSavedKeyNative(true, false), true);
push(results, "uses-saved-key-account", providerDriversOps.usesSavedKeyNative(true, true), false);
push(results, "settings-unreadable", providerDriversOps.settingsUnreadableNative(false, false), true);
push(results, "settings-missing", providerDriversOps.settingsUnreadableNative(false, true), false);
push(
  results,
  "hermes-required",
  providerDriversOps.requireHermesProviderNative(["hermes-setup"], "hermes-setup"),
  true,
);
push(
  results,
  "hermes-not-required",
  providerDriversOps.requireHermesProviderNative(["hermes-setup", "other"], "hermes-setup"),
  false,
);
push(
  results,
  "kimi-env-python",
  parsed(
    providerDriversOps.kimiProcessEnvNative({
      isPython: true,
      savedRegionEnv: { REGION: "eu", SHARED: "saved" },
      agentEnvironment: { SHARED: "agent" },
    }),
  ),
  { REGION: "eu", SHARED: "agent" },
);
push(
  results,
  "kimi-env-plain",
  parsed(
    providerDriversOps.kimiProcessEnvNative({ isPython: false, savedRegionEnv: null, agentEnvironment: { A: "1" } }),
  ),
  { A: "1" },
);
push(
  results,
  "account-env-merge",
  parsed(providerDriversOps.accountEnvironmentMergeNative({ A: "1", B: "agent" }, { B: "account", C: "3" })),
  { A: "1", B: "account", C: "3" },
);
push(results, "claude-setup-dir", providerDriversOps.claudeSetupDirectoryNative(true, "/home/u/.claude"), null);
push(
  results,
  "claude-setup-dir-none",
  providerDriversOps.claudeSetupDirectoryNative(false, "/home/u/.claude"),
  "/home/u/.claude",
);
push(results, "require-driver", providerDriversOps.requireDriverNative(true), true);
push(
  results,
  "account-state-paths",
  parsed(providerDriversOps.accountStatePathsNative({ writable: ["/w1", "/w2"], protected: [] }, true)),
  { state: { writable: ["/w1", "/w2"], protected: [] }, mkdirFolders: ["/w1", "/w2"] },
);

push(
  results,
  "without-runtime-fields",
  agentServiceOps.withoutRuntimeFieldsNative({ agentId: "a1", name: "Ada", runtimeSecret: "x" }, ["runtimeSecret"]),
  { agentId: "a1", name: "Ada" },
);
push(
  results,
  "model-choice",
  agentServiceOps.modelChoiceNative({ provider: "codex", model: "gpt-5", providerAccountId: "acct-1" }),
  {
    provider: "codex",
    model: "gpt-5",
    providerAccountId: "acct-1",
  },
);
push(
  results,
  "model-choice-no-account",
  agentServiceOps.modelChoiceNative({ provider: "codex", model: "gpt-5", providerAccountId: null }),
  { provider: "codex", model: "gpt-5" },
);
push(
  results,
  "backup-effort-choice",
  agentServiceOps.backupEffortNative({ choiceEffort: "high", returnEffort: "low", agentEffort: "medium" }),
  "high",
);
push(
  results,
  "backup-effort-return",
  agentServiceOps.backupEffortNative({ choiceEffort: null, returnEffort: "low", agentEffort: "medium" }),
  "low",
);
push(
  results,
  "usage-limit-of",
  agentServiceOps.usageLimitOfNative({ provider: "claude", accountId: "acct-2", model: "sonnet" }),
  {
    provider: "claude",
    accountId: "acct-2",
    model: "sonnet",
  },
);
push(results, "stop-key-task", agentServiceOps.stopKeyNative("agent-1", "task-9"), "agent-1\u0000task-9");
push(results, "stop-key-plain", agentServiceOps.stopKeyNative("agent-1", null), "agent-1");
push(results, "workspace-only", agentServiceOps.workspaceOnlyUnavailableNative("confined-process", false), true);
push(results, "workspace-confined-ok", agentServiceOps.workspaceOnlyUnavailableNative("confined-process", true), false);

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
  throw new Error(`${report.failed} provider/agent tail case(s) differ. See ${join(outDir, "report.json")}`);
}
