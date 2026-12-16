import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { operations as modelToolsOps } from "../src/backend/agent/model-tools-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "requested-runtime-native-e2e");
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
function check(name: string, pass: boolean, native: unknown): void {
  results.push({ name, pass, nativeUsed: native !== undefined });
}
const runtime = parseNative(
  modelToolsOps.requestedRuntimeNative({
    requested: {
      provider: "codex",
      id: "gpt-x",
      supportedReasoningEfforts: ["low", "high"],
      defaultReasoningEffort: "low",
    },
    requestEffort: null,
    pendingProvider: "codex",
    pendingEffort: "high",
    targetEffort: "medium",
    current: null,
    currentEffortKind: null,
  }),
);
check(
  "runtime-kept-effort",
  isDynamicRecord(runtime) &&
    runtime.kind === "runtime" &&
    runtime.model === "gpt-x" &&
    runtime.reasoningEffort === "high",
  runtime,
);
const effort = parseNative(
  modelToolsOps.requestedRuntimeNative({
    requested: null,
    requestEffort: "high",
    pendingProvider: null,
    pendingEffort: null,
    targetEffort: "medium",
    current: { provider: "codex", id: "gpt-x", supportedReasoningEfforts: ["high"], defaultReasoningEffort: "low" },
    currentEffortKind: "ok",
  }),
);
check("effort-ok", isDynamicRecord(effort) && effort.kind === "effort" && effort.reasoningEffort === "high", effort);
const missing = parseNative(
  modelToolsOps.requestedRuntimeNative({
    requested: null,
    requestEffort: "high",
    pendingProvider: null,
    pendingEffort: null,
    targetEffort: "medium",
    current: null,
    currentEffortKind: null,
  }),
);
check(
  "model-not-listed",
  isDynamicRecord(missing) && missing.kind === "error" && missing.error === "modelNotListed",
  missing,
);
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
  throw new Error(`${report.failed} requested runtime case(s) differ. See ${join(outDir, "report.json")}`);
}
