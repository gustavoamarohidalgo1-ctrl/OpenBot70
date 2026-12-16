import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { operations as creditMediaPlanOps } from "../src/backend/agent/credit-media-plan-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "planned-job-native-e2e");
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
  creditMediaPlanOps.plannedJobBaseNative({
    models: [{ id: "m1", kind: "image" }],
    kind: "image",
    chosen: {
      id: "m1",
      kind: "image",
      defaultAspect: "16:9",
      aspects: ["16:9", "1:1"],
      resolutions: ["1024"],
      audio: false,
    },
    argsModel: null,
    inputProblem: null,
    args: { prompt: "a cat" },
    listTool: "list_media_models",
  }),
);
const job = isDynamicRecord(native) && isDynamicRecord(native.job) ? native.job : undefined;
results.push({
  name: "planned-job-base",
  pass:
    job?.model === "m1" &&
    job?.prompt === "a cat" &&
    job?.aspect === "16:9" &&
    job?.duration === null &&
    job?.audio === false,
  nativeUsed: native !== undefined,
});
const empty = parseNative(
  creditMediaPlanOps.plannedJobBaseNative({
    models: [],
    kind: "video",
    chosen: null,
    argsModel: null,
    inputProblem: null,
    args: { prompt: "x" },
    listTool: "list_media_models",
  }),
);
results.push({
  name: "planned-job-empty",
  pass: isDynamicRecord(empty) && empty.error === "No video model is available now. Try again later.",
  nativeUsed: empty !== undefined,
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
  throw new Error(`${report.failed} planned job case(s) differ. See ${join(outDir, "report.json")}`);
}
