import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as threadEventCompactionOps } from "../src/backend/database/thread-event-compaction-native";
import { redactModeNative } from "../src/backend/muse-client-native";
import { operations as museDaemonClientOps } from "../src/backend/muse-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-eightythree-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(results, "redact-mode-stream", redactModeNative({ hasTurn: true, statusInProgress: true }), { mode: "stream" });
push(
  results,
  "redact-fields-present",
  museDaemonClientOps.redactFieldsPresentNative({
    textIsString: true,
    toolIsString: false,
    argsIsString: true,
    visibleOutputIsString: false,
    commandTextIsString: true,
    failureReasonIsString: false,
    summaryIsArray: true,
  }),
  {
    textPresent: true,
    toolPresent: false,
    argsPresent: true,
    visibleOutputPresent: false,
    commandTextPresent: true,
    failureReasonPresent: false,
    summaryIsArray: true,
  },
);
push(
  results,
  "compact-row-deletable",
  threadEventCompactionOps.compactRowDecisionNative({
    eventTypeIsConversationUpdated: true,
    generatedCommandMatches: true,
    hasRecord: true,
    branchIsChanges: false,
  }),
  { deletable: true, compactChanges: false },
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
  throw new Error(`${report.failed} misc sweep eightythree case(s) differ. See ${join(outDir, "report.json")}`);
}
