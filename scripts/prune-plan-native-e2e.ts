import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { prunePlanNative } from "../src/backend/database/retention-pruner-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "prune-plan-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];
const present = prunePlanNative.document("object", "thread", 42);
results.push({
  name: "prune-present",
  pass: isDynamicRecord(present) && present.cutoffSequence === 42,
  nativeUsed: present !== undefined,
});
const absent = prunePlanNative.document("object", "sync", null);
results.push({
  name: "prune-absent",
  pass: isDynamicRecord(absent) && absent.cutoffSequence === null,
  nativeUsed: absent !== undefined,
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
  throw new Error(`${report.failed} prune plan case(s) differ. See ${join(outDir, "report.json")}`);
}
