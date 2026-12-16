import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-11-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const stringCases: { name: string; value: string | null; expected: string }[] = [
  { name: "plain", value: "hello", expected: "hello" },
  { name: "padded", value: "  padded  ", expected: "padded" },
  { name: "blank", value: "   ", expected: "" },
  { name: "missing", value: null, expected: "" },
];

const numberCases: { name: string; value: number | null; expected: string }[] = [
  { name: "integer", value: 42, expected: "42" },
  { name: "float", value: 1.5, expected: "1.5" },
  { name: "zero", value: 0, expected: "0" },
  { name: "missing-number", value: null, expected: "" },
];
const results: CaseResult[] = [];
for (const entry of stringCases) {
  const native = claudeHelpersOps.claudeStringValueNative(entry.value);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
for (const entry of numberCases) {
  const native = claudeHelpersOps.claudeNumberValueNative(entry.value);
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
  throw new Error(`${report.failed} claude helpers 11 case(s) differ. See ${join(outDir, "report.json")}`);
}
