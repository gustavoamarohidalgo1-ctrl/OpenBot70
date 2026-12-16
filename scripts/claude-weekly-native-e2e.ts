import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeResetSecondsNative, claudeWeeklyKeysNative } from "../src/backend/claude-weekly-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-weekly-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const weeklyCases: { name: string; model: string | null; expected: string[] }[] = [
  { name: "sonnet", model: "claude-sonnet-4", expected: ["seven_day_sonnet", "seven_day"] },
  { name: "opus", model: "claude-opus-4", expected: ["seven_day"] },
  { name: "null-model", model: null, expected: ["seven_day"] },
  { name: "empty-model", model: "", expected: ["seven_day"] },
];

const resetCases: { name: string; value: number | null; expected: number }[] = [
  { name: "seconds", value: 1700000000, expected: 1700000000 },
  { name: "millis", value: 1700000000000, expected: 1700000000 },
  { name: "zero", value: 0, expected: -1 },
  { name: "negative", value: -5, expected: -1 },
  { name: "missing", value: null, expected: -1 },
];
const results: CaseResult[] = [];
for (const entry of weeklyCases) {
  const native = claudeWeeklyKeysNative(entry.model);
  results.push({
    name: entry.name,
    pass: JSON.stringify(native) === JSON.stringify(entry.expected),
    nativeUsed: native !== undefined,
  });
}
for (const entry of resetCases) {
  const native = claudeResetSecondsNative(entry.value);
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
  throw new Error(`${report.failed} claude weekly case(s) differ. See ${join(outDir, "report.json")}`);
}
