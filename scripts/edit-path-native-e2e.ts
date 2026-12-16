import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { Schema } from "effect";
import { operations as browserSnapshotDeliveryOps } from "../src/backend/browser-snapshot-delivery-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "edit-path-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): Schema.Json | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
const native = parseNative(
  browserSnapshotDeliveryOps.editPathNative({
    trace: [
      [0, 0, 0],
      [1, 1, 1],
    ],
    offset: 1,
    before: ["a", "b"],
    after: ["a", "c"],
  }),
);
results.push({
  name: "edit-path",
  pass: Array.isArray(native) && native.length > 0 && isDynamicRecord(native[0]),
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
  throw new Error(`${report.failed} edit path case(s) differ. See ${join(outDir, "report.json")}`);
}
