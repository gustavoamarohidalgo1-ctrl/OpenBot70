import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { operations as modelToolsOps } from "../src/backend/agent/model-tools-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "custom-endpoint-models-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
function model(id: string, provider: string) {
  return { id, name: id, provider, defaultReasoningEffort: "medium", supportedReasoningEfforts: ["medium"] };
}
const results: CaseResult[] = [];
const native = parseNative(
  modelToolsOps.customEndpointModelsNative({
    endpoints: [
      { id: "ep1", name: "Local", provider: "codex", loading: false },
      { id: "ep2", name: "Empty", provider: "codex", loading: false },
    ],
    models: [model("ep1/gpt-x", "codex"), model("ep1/gpt-y", "codex"), model("other", "claude")],
    turnedOffFlags: [false, true, false],
    statuses: [
      { id: "codex", off: false, state: "available", message: null, lastError: null },
      { id: "claude", off: false, state: "available", message: null, lastError: null },
    ],
    words: [],
    labels: [
      ["codex", "Codex"],
      ["claude", "Claude"],
    ],
    shortListLength: 8,
    fixIn: "Server settings > Providers",
    customSettings: "Server settings > Providers > Custom provider",
  }),
);
const list = Array.isArray(native) ? native : undefined;
const first = isDynamicRecord(list?.[0]) ? list[0] : undefined;
const second = isDynamicRecord(list?.[1]) ? list[1] : undefined;
const turnedOff = isDynamicRecord(first?.turnedOffModels) ? first.turnedOffModels : undefined;
results.push({
  name: "custom-endpoints",
  pass:
    list?.length === 2 &&
    Array.isArray(first?.models) &&
    first.models.join(",") === "ep1/gpt-x" &&
    Array.isArray(turnedOff?.models) &&
    turnedOff.models.join(",") === "ep1/gpt-y" &&
    second?.id === "ep2" &&
    typeof second?.message === "string" &&
    second.message.includes("lists no model of this endpoint"),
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
  throw new Error(`${report.failed} custom endpoint models case(s) differ. See ${join(outDir, "report.json")}`);
}
