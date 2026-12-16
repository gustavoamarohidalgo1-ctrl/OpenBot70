import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-9-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const primary = JSON.stringify({ usedPercent: 10, windowDurationMins: 300, resetsAt: 1700000000 });
const secondary = JSON.stringify({ usedPercent: 20, windowDurationMins: 10080, resetsAt: null });
const results: CaseResult[] = [];
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => canonical(entry)).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
for (const [name, primaryText, secondaryText, expected] of [
  ["both", primary, secondary, { primary: JSON.parse(primary), secondary: JSON.parse(secondary) }],
  ["primary-only", primary, null, { primary: JSON.parse(primary) }],
  ["secondary-only", null, secondary, { secondary: JSON.parse(secondary) }],
  ["none", null, null, ""],
] as const) {
  const nativeText = claudeHelpersOps.claudePushedWindowsNative(primaryText, secondaryText);
  const native = nativeText === undefined || nativeText === "" ? nativeText : JSON.parse(nativeText);
  results.push({ name, pass: canonical(native) === canonical(expected), nativeUsed: nativeText !== undefined });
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
  throw new Error(`${report.failed} claude helpers 9 case(s) differ. See ${join(outDir, "report.json")}`);
}
