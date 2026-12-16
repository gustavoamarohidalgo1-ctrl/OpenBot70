import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { documentIdFunctionNative, documentIdsExpressionNative } from "../src/backend/dom-quiet-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-builders-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const propertyJson = JSON.stringify("openbot.documentId");
const results: CaseResult[] = [];
const idsScript = documentIdsExpressionNative(propertyJson, JSON.stringify(["a", "b"]), 5000) ?? "";
results.push({
  name: "document-ids",
  pass:
    idsScript.includes('const key = "openbot.documentId";') &&
    idsScript.includes('const wanted = new Set(["a","b"]);') &&
    idsScript.includes("scanned < 5000"),
  nativeUsed: idsScript !== "",
});
const fnScript = documentIdFunctionNative(propertyJson) ?? "";
results.push({
  name: "document-id-function",
  pass: fnScript.startsWith("function() {") && fnScript.includes('const key = "openbot.documentId";'),
  nativeUsed: fnScript !== "",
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
  throw new Error(`${report.failed} browser builders case(s) differ. See ${join(outDir, "report.json")}`);
}
