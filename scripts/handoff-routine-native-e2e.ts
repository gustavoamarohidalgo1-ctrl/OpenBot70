import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { newestMessagesNative, renderRoutineHandoffNative } from "../src/backend/agent/handoff-history-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "handoff-routine-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: JSON.stringify(native) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
  });
}
check(
  "newest-messages",
  newestMessagesNative({
    rows: [
      { id: "m1", rendered: "first" },
      { id: "m2", rendered: "second" },
    ],
    orderedIds: ["m1", "m2"],
    budget: 100,
    excerptLimit: 2000,
  }),
  { text: "first\n\nsecond", size: 15 },
);
check(
  "render-routine",
  renderRoutineHandoffNative({
    header: "HEADER",
    runsHeader: "RUNS",
    chatHeader: "CHAT",
    handoffEnd: "END",
    runsText: "old run",
    recentText: "new chat",
  }),
  "HEADER\n\nRUNS\n\nold run\n\nCHAT\n\nnew chat\n\nEND",
);
check(
  "render-routine-empty",
  renderRoutineHandoffNative({
    header: "HEADER",
    runsHeader: "RUNS",
    chatHeader: "CHAT",
    handoffEnd: "END",
    runsText: "",
    recentText: "",
  }),
  "",
);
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
  throw new Error(`${report.failed} handoff routine case(s) differ. See ${join(outDir, "report.json")}`);
}
