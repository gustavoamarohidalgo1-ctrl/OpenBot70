import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { modelsFromSessionSetupNative } from "../src/backend/acp-configuration-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "models-from-setup-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
const native = parseNative(
  modelsFromSessionSetupNative({
    discovered: [
      {
        id: "gpt-x",
        name: "GPT X",
        description: null,
        defaultReasoningEffort: null,
        supportedReasoningEfforts: ["high"],
        reasoningEffortWireValues: { high: "High" },
        usesModelReasoningEffort: true,
      },
    ],
    grouped: false,
    fromConfig: [{ id: "cfg-1" }],
    configReasoning: {
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: ["medium", "high"],
      reasoningEffortConfigurable: true,
      reasoningEffortWireValues: { medium: "medium" },
    },
  }),
);
const list = Array.isArray(native) ? native : undefined;
const first = isDynamicRecord(list?.[0]) ? list[0] : undefined;
results.push({
  name: "models-from-setup",
  pass:
    list?.length === 1 &&
    first?.id === "gpt-x" &&
    first?.description === "Model discovered from ACP CLI through ACP." &&
    first?.defaultReasoningEffort === "high" &&
    first?.reasoningEffortConfigurable === true &&
    isDynamicRecord(first?.reasoningEffortWireValues) &&
    first.reasoningEffortWireValues.high === "High",
  nativeUsed: native !== undefined,
});
const grouped = parseNative(
  modelsFromSessionSetupNative({
    discovered: [{ id: "gpt-x" }],
    grouped: true,
    fromConfig: [{ id: "cfg-1" }],
    configReasoning: {},
  }),
);
results.push({
  name: "models-grouped-config",
  pass: Array.isArray(grouped) && isDynamicRecord(grouped[0]) && grouped[0].id === "cfg-1",
  nativeUsed: grouped !== undefined,
});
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
  throw new Error(`${report.failed} models from setup case(s) differ. See ${join(outDir, "report.json")}`);
}
