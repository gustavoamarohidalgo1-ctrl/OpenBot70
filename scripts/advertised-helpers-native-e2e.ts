import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { compactSchemaNative, mergeTaggedObjectsNative } from "../src/backend/agent/advertised-json-schema-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "advertised-helpers-native-e2e");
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
const merged = parseNative(
  mergeTaggedObjectsNative([
    { type: "object", properties: { kind: { const: "a" }, x: { type: "string" } }, required: ["kind"] },
    {
      type: "object",
      properties: { kind: { const: "b" }, y: { type: "number" } },
      required: ["kind"],
      additionalProperties: false,
    },
  ]),
);
const mergedRecord = isDynamicRecord(merged) ? merged : undefined;
results.push({
  name: "merge-tagged",
  pass:
    mergedRecord?.type === "object" &&
    isDynamicRecord(mergedRecord?.properties) &&
    isDynamicRecord(mergedRecord.properties.kind) &&
    Array.isArray(mergedRecord.properties.kind.enum),
  nativeUsed: merged !== undefined,
});
const compacted = parseNative(
  compactSchemaNative({ type: "string", $schema: "http://x", minLength: 2, title: "Kept" }),
);
results.push({
  name: "compact-schema",
  pass: isDynamicRecord(compacted) && compacted.type === "string" && !("$schema" in compacted),
  nativeUsed: compacted !== undefined,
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
  throw new Error(`${report.failed} advertised helpers case(s) differ. See ${join(outDir, "report.json")}`);
}
