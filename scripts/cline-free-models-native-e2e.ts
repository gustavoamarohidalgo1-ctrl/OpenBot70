import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AcpModel } from "../src/backend/acp-configuration";
import { tierModel } from "../src/backend/cline-free-models";
import { clineTierModelNative } from "../src/backend/cline-free-models-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "cline-free-models-native-e2e");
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

function normalizedText(model: AcpModel): string {
  return JSON.stringify({
    id: model.id,
    name: model.name,
    description: model.description,
    defaultReasoningEffort: model.defaultReasoningEffort,
    supportedReasoningEfforts: model.supportedReasoningEfforts,
    reasoningEffortConfigurable: model.reasoningEffortConfigurable,
    reasoningEffortWireValues: [...model.reasoningEffortWireValues.entries()],
    usesModelReasoningEffort: model.usesModelReasoningEffort,
    unlisted: model.unlisted,
  });
}

interface TierCase {
  readonly name: string;
  readonly entry: { id: string; name?: string; description?: string };
  readonly tier: string;
  readonly provider: string;
  readonly nativeExpected: boolean;
}

const cases: TierCase[] = [
  {
    name: "free-given-name",
    entry: { id: "cline-free/minimax-m3.1-flash", name: "Minimax M3.1 Flash" },
    tier: "free",
    provider: "cline",
    nativeExpected: true,
  },
  {
    name: "free-missing-name",
    entry: { id: "cline-free/nemotron-3.5-super-vl" },
    tier: "free",
    provider: "cline",
    nativeExpected: true,
  },
  {
    name: "free-blank-name",
    entry: { id: "cline-free/solar-mini4", name: "   " },
    tier: "free",
    provider: "cline",
    nativeExpected: true,
  },
  {
    name: "name-equals-id",
    entry: { id: "cline-free/mimo-v2.6-flash", name: "cline-free/mimo-v2.6-flash" },
    tier: "free",
    provider: "cline",
    nativeExpected: true,
  },
  {
    name: "existing-free-suffix",
    entry: { id: "cline-free/x1", name: "Model One (Free)" },
    tier: "free",
    provider: "cline",
    nativeExpected: true,
  },
  {
    name: "existing-free-suffix-lower",
    entry: { id: "cline-free/x2", name: "Model Two (free)" },
    tier: "free",
    provider: "cline",
    nativeExpected: true,
  },
  {
    name: "id-without-slash",
    entry: { id: "plainmodel" },
    tier: "free",
    provider: "cline",
    nativeExpected: true,
  },
  {
    name: "id-multiple-slashes",
    entry: { id: "a/b/c" },
    tier: "free",
    provider: "cline",
    nativeExpected: true,
  },
  {
    name: "description-present",
    entry: { id: "cline-free/x3", name: "Model Three", description: "  A fast model  " },
    tier: "free",
    provider: "cline",
    nativeExpected: true,
  },
  {
    name: "description-blank",
    entry: { id: "cline-free/x4", description: "   " },
    tier: "free",
    provider: "cline",
    nativeExpected: true,
  },
  {
    name: "pass-tier",
    entry: { id: "cline-pass/deepseek-v4-pro", name: "DeepSeek V4 Pro" },
    tier: "ClinePass",
    provider: "cline-pass",
    nativeExpected: true,
  },
  {
    name: "pass-existing-suffix",
    entry: { id: "cline-pass/glm-5.3", name: "GLM 5.3 (clinepass)" },
    tier: "ClinePass",
    provider: "cline-pass",
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    entry: { id: "cline-free/x5", name: "café model" },
    tier: "free",
    provider: "cline",
    nativeExpected: false,
  },
];

for (const entry of cases) {
  process.env.OPENBOT_CLINE_MODELS_DISABLED = "1";
  const expected = tierModel(entry.entry, entry.tier, entry.provider);
  delete process.env.OPENBOT_CLINE_MODELS_DISABLED;
  const nativeParts = clineTierModelNative(entry.entry, entry.tier, entry.provider);
  const nativeModel =
    nativeParts === undefined
      ? undefined
      : { ...nativeParts, reasoningEffortWireValues: new Map([["medium", "medium"]]) };
  record(
    entry.name,
    normalizedText(tierModel(entry.entry, entry.tier, entry.provider)) === normalizedText(expected) &&
      (entry.nativeExpected
        ? nativeModel !== undefined && normalizedText(nativeModel) === normalizedText(expected)
        : nativeParts === undefined),
    nativeParts !== undefined,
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
  throw new Error(`${report.failed} cline model case(s) differ. See ${join(outDir, "report.json")}`);
}
