import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { museStateErrorNative } from "../src/backend/muse-state-error-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "muse-state-error-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: { name: string; code: string; expected: string }[] = [
  { name: "busy", code: "museBusy", expected: "museBusy" },
  { name: "stopped", code: "museStopped", expected: "museStopped" },
  { name: "method", code: "museMethodUnsupported", expected: "museMethodUnsupported" },
  { name: "unknown", code: "somethingElse", expected: "" },
  { name: "empty", code: "", expected: "" },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = museStateErrorNative(entry.code);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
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
  throw new Error(`${report.failed} muse state error case(s) differ. See ${join(outDir, "report.json")}`);
}
