import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { availableModelsNative } from "../src/backend/acp-configuration-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "available-models-native-e2e");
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
const validEfforts = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
const native = parseNative(
  availableModelsNative(
    {
      models: {
        availableModels: [
          {
            modelId: " gpt-x ",
            name: " GPT X ",
            description: " desc ",
            _meta: {
              reasoningEfforts: [{ value: "High" }, { value: "thinking" }, { value: "off" }],
              reasoningEffort: "extra-high",
            },
          },
          { modelId: "gpt-x", name: "duplicate" },
          {
            modelId: "gpt-y",
            _meta: { supportsReasoningEffort: false, reasoningEfforts: [{ value: "low" }] },
          },
        ],
      },
    },
    validEfforts,
  ),
);
const list = Array.isArray(native) ? native : undefined;
const first = isDynamicRecord(list?.[0]) ? list[0] : undefined;
const second = isDynamicRecord(list?.[1]) ? list[1] : undefined;
const wire = isDynamicRecord(first?.reasoningEffortWireValues) ? first.reasoningEffortWireValues : undefined;
results.push({
  name: "available-models",
  pass:
    list?.length === 2 &&
    first?.id === "gpt-x" &&
    first?.name === "GPT X" &&
    first?.description === "desc" &&
    first?.defaultReasoningEffort === "xhigh" &&
    Array.isArray(first?.supportedReasoningEfforts) &&
    first.supportedReasoningEfforts.join(",") === "high,none" &&
    wire?.high === "High" &&
    wire?.none === "off" &&
    first?.usesModelReasoningEffort === true &&
    second?.id === "gpt-y" &&
    second?.name === "gpt-y" &&
    second?.usesModelReasoningEffort === false &&
    Array.isArray(second?.supportedReasoningEfforts) &&
    second.supportedReasoningEfforts.join(",") === "medium",
  nativeUsed: native !== undefined,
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
  throw new Error(`${report.failed} available models case(s) differ. See ${join(outDir, "report.json")}`);
}
