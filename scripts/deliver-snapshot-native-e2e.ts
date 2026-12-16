import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { operations as browserSnapshotDeliveryOps } from "../src/backend/browser-snapshot-delivery-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "deliver-snapshot-native-e2e");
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
  browserSnapshotDeliveryOps.deliverSnapshotNative({
    elements: [{ ref: "r2:new" }, { ref: "r3:changed" }],
    elementKeys: ["new", "changed"],
    bodies: ["body-new", "body-changed"],
    lines: ["line-new", "line-changed"],
    currentFlags: [false, true],
    baseElements: [
      { key: "changed", ref: "r1:changed", body: "body-old" },
      { key: "gone", ref: "r1:gone", body: "body-gone" },
    ],
    baseText: "old text",
    baseRevision: 7,
    textChanges: [],
    textChangesLength: 2,
    snapshotText: "old text",
    snapshotRest: { url: "https://example.com/", revision: 8 },
  }),
);
const payload = isDynamicRecord(native) && isDynamicRecord(native.payload) ? native.payload : undefined;
const diff = isDynamicRecord(payload?.diff) ? payload.diff : undefined;
results.push({
  name: "deliver-snapshot",
  pass:
    Array.isArray(diff?.added) &&
    diff.added.join(",") === "line-new" &&
    Array.isArray(diff?.changed) &&
    diff.changed.join(",") === "line-changed" &&
    Array.isArray(diff?.removed) &&
    diff.removed.join(",") === "r1:gone" &&
    diff.since === 7 &&
    payload?.url === "https://example.com/",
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
  throw new Error(`${report.failed} deliver snapshot case(s) differ. See ${join(outDir, "report.json")}`);
}
