import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { codexOpenaiModelsUrl } from "../src/backend/agent/codex-model-source";
import { codexOpenaiModelsUrlNative } from "../src/backend/agent/codex-models-url-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "codex-models-url-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly config: unknown;
  readonly providerId: string;
  readonly baseUrl: string;
}

const cases: Case[] = [
  { name: "default-openai", config: {}, providerId: "openai", baseUrl: "https://api.openai.com/v1" },
  {
    name: "custom-provider",
    config: { model_provider: "custom" },
    providerId: "custom",
    baseUrl: "https://api.openai.com/v1",
  },
  {
    name: "custom-base",
    config: { openai_base_url: "https://proxy.example.com/v1/" },
    providerId: "openai",
    baseUrl: "https://proxy.example.com/v1",
  },
  {
    name: "http-base",
    config: { openai_base_url: "http://localhost:11434/v1" },
    providerId: "openai",
    baseUrl: "http://localhost:11434/v1",
  },
  { name: "invalid-base", config: { openai_base_url: "not a url" }, providerId: "openai", baseUrl: "not a url" },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_CODEX_MODELS_URL_DISABLED = "1";
  const expected = codexOpenaiModelsUrl(entry.config);
  delete process.env.OPENBOT_CODEX_MODELS_URL_DISABLED;
  const nativeRaw = codexOpenaiModelsUrlNative(entry.providerId, entry.baseUrl);
  const native = nativeRaw === undefined ? undefined : nativeRaw === "" ? null : nativeRaw;
  const wired = codexOpenaiModelsUrl(entry.config);
  process.env.OPENBOT_CODEX_MODELS_URL_DISABLED = "1";
  const fallback = codexOpenaiModelsUrl(entry.config);
  delete process.env.OPENBOT_CODEX_MODELS_URL_DISABLED;
  const pass = wired === expected && fallback === expected && native === expected;
  results.push({ name: entry.name, pass, nativeUsed: nativeRaw !== undefined });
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
  throw new Error(`${report.failed} codex models url case(s) differ. See ${join(outDir, "report.json")}`);
}
