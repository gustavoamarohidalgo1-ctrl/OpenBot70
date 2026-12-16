import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { filteredRecentDirectNative } from "../src/backend/filtered-recent-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "filtered-recent-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: { name: string; searchesHistory: boolean; hasQuery: boolean; hasBefore: boolean; expected: boolean }[] = [
  { name: "searches", searchesHistory: true, hasQuery: true, hasBefore: false, expected: true },
  { name: "plain", searchesHistory: false, hasQuery: false, hasBefore: false, expected: true },
  { name: "query", searchesHistory: false, hasQuery: true, hasBefore: false, expected: false },
  { name: "before", searchesHistory: false, hasQuery: false, hasBefore: true, expected: false },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = filteredRecentDirectNative(entry.searchesHistory, entry.hasQuery, entry.hasBefore);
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
  throw new Error(`${report.failed} filtered recent case(s) differ. See ${join(outDir, "report.json")}`);
}
