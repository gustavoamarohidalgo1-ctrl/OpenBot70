import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promptCacheChoicePresentNative } from "../src/backend/prompt-cache-env-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "prompt-cache-env-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: { name: string; present: boolean[]; expected: boolean }[] = [
  { name: "none", present: [false, false], expected: false },
  { name: "one", present: [false, true, false], expected: true },
  { name: "empty", present: [], expected: false },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = promptCacheChoicePresentNative(entry.present);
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
  throw new Error(`${report.failed} prompt cache env case(s) differ. See ${join(outDir, "report.json")}`);
}
