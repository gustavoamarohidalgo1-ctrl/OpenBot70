import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withoutTagsNative } from "../src/backend/agent/visual-page-text-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "without-tags-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];
const native = withoutTagsNative("<p>Hello <b>world</b></p><script>var x = 1;</script><p>Next</p>");
results.push({
  name: "without-tags",
  pass: native !== undefined && native.includes("Hello world") && !native.includes("var x"),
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
  throw new Error(`${report.failed} without tags case(s) differ. See ${join(outDir, "report.json")}`);
}
