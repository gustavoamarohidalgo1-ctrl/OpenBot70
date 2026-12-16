import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_PROVIDERS, agentProviderDescriptor } from "@openbot/contracts/ipc";
import { defaultUsageModel, removalKey } from "../src/backend/agent/provider-accounts";
import { defaultUsageModelNative, removalKeyNative } from "../src/backend/agent/provider-accounts-default-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-accounts-default-native-e2e");
mkdirSync(outDir, { recursive: true });

const results = AGENT_PROVIDERS.map((provider) => {
  const model = agentProviderDescriptor(provider).defaultModel || null;
  const expected = provider === "codex" ? null : model;
  const native = defaultUsageModelNative(provider, model);
  const actual = defaultUsageModel(provider);
  return {
    name: String(provider),
    pass: native === expected && actual === (expected ?? undefined),
    nativeUsed: native !== undefined,
  };
});

const key = removalKeyNative("claude", "acct-1");
results.push({
  name: "removal-key",
  pass: key === "claude\nacct-1" && removalKey("claude", "acct-1") === key,
  nativeUsed: key !== undefined,
});
const ignoredModel = defaultUsageModelNative("codex", "sample-model");
results.push({
  name: "codex-none",
  pass: ignoredModel === null && defaultUsageModel("codex") === undefined,
  nativeUsed: ignoredModel !== undefined,
});

const report = {
  total: results.length,
  failed: results.filter((entry) => !entry.pass).length,
  nativeUsed: results.filter((entry) => entry.nativeUsed).length,
  cases: results,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(
  `${JSON.stringify({ total: report.total, failed: report.failed, nativeUsed: report.nativeUsed }, null, 2)}\n`,
);
if (report.failed > 0) {
  throw new Error(`${report.failed} provider account checks failed. See ${join(outDir, "report.json")}`);
}
