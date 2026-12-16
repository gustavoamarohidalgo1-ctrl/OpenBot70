import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { operations as channelGraphOps } from "../src/backend/channel-graph-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "channel-graph-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const tasks = [
  { id: "a", parentTaskId: null, state: "running", dependencies: [] },
  { id: "b", parentTaskId: "a", state: "running", dependencies: ["a"] },
  { id: "c", parentTaskId: "b", state: "completed", dependencies: ["b"] },
  { id: "d", parentTaskId: null, state: "running", dependencies: ["c"] },
];
const results: CaseResult[] = [];
const descendantsRaw = parseNative(channelGraphOps.channelDescendantsNative(tasks, "a"));
const descendantIds = Array.isArray(descendantsRaw)
  ? descendantsRaw.map((entry) => (isDynamicRecord(entry) && typeof entry.id === "string" ? entry.id : undefined))
  : undefined;
results.push({
  name: "descendants",
  pass: JSON.stringify(descendantIds) === JSON.stringify(["a", "b"]),
  nativeUsed: descendantIds !== undefined,
});
results.push({
  name: "depends-on",
  pass:
    channelGraphOps.channelDependsOnNative(tasks, "d", "a") === true &&
    channelGraphOps.channelDependsOnNative(tasks, "d", "x") === false,
  nativeUsed: channelGraphOps.channelDependsOnNative(tasks, "d", "a") !== undefined,
});
results.push({
  name: "conflicting-resource",
  pass:
    channelGraphOps.conflictingResourceNative(["browser", "workspace:/tmp/a"], ["workspace:/tmp/a/sub"], "/") ===
      "workspace:/tmp/a" && channelGraphOps.conflictingResourceNative(["browser"], ["other"], "/") === "",
  nativeUsed: channelGraphOps.conflictingResourceNative(["browser"], ["browser"], "/") !== undefined,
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
  throw new Error(`${report.failed} channel graph case(s) differ. See ${join(outDir, "report.json")}`);
}
