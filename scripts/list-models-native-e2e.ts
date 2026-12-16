import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { operations as modelToolsOps } from "../src/backend/agent/model-tools-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "list-models-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const model = (id: string, provider: string, extra: DynamicRecord = {}) => ({
  id,
  name: id,
  provider,
  defaultReasoningEffort: "medium",
  supportedReasoningEfforts: ["medium"],
  ...extra,
});
const results: CaseResult[] = [];
const native = parseNative(
  modelToolsOps.listModelsNative({
    providersList: ["codex", "claude"],
    requestProvider: null,
    preferredProvider: "codex",
    words: [],
    models: [model("gpt-5", "codex"), model("gpt-4", "codex"), model("claude-opus", "claude")],
    turnedOffFlags: [false, true, false],
    statuses: [
      { id: "codex", off: false, state: "available", message: null, lastError: null },
      { id: "claude", off: false, state: "available", message: null, lastError: null },
    ],
    inUse: [],
    accountsByProvider: [
      ["codex", null],
      ["claude", null],
    ],
    defaults: [
      ["codex", "gpt-5"],
      ["claude", "claude-opus"],
    ],
    labels: [
      ["codex", "Codex"],
      ["claude", "Claude"],
    ],
    customEndpoints: [],
    shortListLength: 8,
    queryLimit: 20,
    fixIn: "Server settings > Providers",
    needsUserStates: ["sign-in-required", "outdated", "error"],
    openrouterNoMatchReason: "OR-REASON",
    customSettings: "Server settings > Providers > Custom provider",
  }),
);
const nativeRecord = isDynamicRecord(native) ? native : undefined;
const providersRaw = Array.isArray(nativeRecord?.providers) ? nativeRecord.providers : undefined;
const firstProvider = isDynamicRecord(providersRaw?.[0]) ? providersRaw[0] : undefined;
const firstModels = Array.isArray(firstProvider?.models) ? firstProvider.models : undefined;
const firstTurnedOff = isDynamicRecord(firstProvider?.turnedOffModels) ? firstProvider.turnedOffModels : undefined;
const firstTurnedModels = Array.isArray(firstTurnedOff?.models) ? firstTurnedOff.models : undefined;
results.push({
  name: "list-models",
  pass:
    providersRaw !== undefined &&
    providersRaw.length === 2 &&
    firstProvider?.defaultModel === "gpt-5" &&
    firstModels?.length === 1 &&
    firstTurnedModels?.[0] === "gpt-4",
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
  throw new Error(`${report.failed} list models case(s) differ. See ${join(outDir, "report.json")}`);
}
