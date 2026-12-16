import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { filteredRecentNoteNative } from "../src/backend/filtered-recent-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "filtered-recent-2-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: { name: string; searchedNote: string | null; note: string | null; limit: number; expected: string }[] = [
  { name: "searched", searchedNote: "searched note", note: "original", limit: 10, expected: "searched note" },
  {
    name: "fallback-note",
    searchedNote: null,
    note: "original",
    limit: 10,
    expected: "original query and before searched only the newest 10 messages.",
  },
  {
    name: "fallback-empty",
    searchedNote: null,
    note: null,
    limit: 5,
    expected: "query and before searched only the newest 5 messages.",
  },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = filteredRecentNoteNative(entry.searchedNote, entry.note, entry.limit);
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
  throw new Error(`${report.failed} filtered recent 2 case(s) differ. See ${join(outDir, "report.json")}`);
}
