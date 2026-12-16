import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-7-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: { name: string; ids: string[]; newId: string; limit: number; expected: string[] }[] = [
  { name: "append", ids: ["a", "b"], newId: "c", limit: 3, expected: ["a", "b", "c"] },
  { name: "evict-oldest", ids: ["a", "b", "c"], newId: "d", limit: 3, expected: ["b", "c", "d"] },
  { name: "already-present", ids: ["a", "b"], newId: "a", limit: 3, expected: ["a", "b"] },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = claudeHelpersOps.takePromptKeepNative(entry.ids, entry.newId, entry.limit);
  results.push({
    name: entry.name,
    pass: JSON.stringify(native) === JSON.stringify(entry.expected),
    nativeUsed: native !== undefined,
  });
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
  throw new Error(`${report.failed} claude helpers 7 case(s) differ. See ${join(outDir, "report.json")}`);
}
