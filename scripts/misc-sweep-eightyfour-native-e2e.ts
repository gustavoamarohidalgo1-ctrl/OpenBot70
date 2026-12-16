import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { threadDeleteGuardNative } from "../src/backend/agent-threads/agent-thread-store-native";
import { rowsBeforeDecisionNative } from "../src/backend/database/conversation-queries-native";
import { operations as threadEventCompactionOps } from "../src/backend/database/thread-event-compaction-native";
import { operations as mailboxStoreOps } from "../src/backend/mailbox-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-eightyfour-native-e2e");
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

push(
  results,
  "conversation-selection",
  mailboxStoreOps.conversationSelectionNative({
    entries: [
      { present: true, active: false, beforeFromCreatedAt: false },
      { present: true, active: true, beforeFromCreatedAt: true },
      { present: true, active: false, beforeFromCreatedAt: false },
    ],
    limit: 1,
  }),
  { selectedIndices: [2, 1] },
);
push(results, "batch-completion-record", threadEventCompactionOps.batchCompletionGuardNative({ reachedEnd: true }), {
  recordCompletion: true,
});
push(
  results,
  "rows-before-found",
  rowsBeforeDecisionNative({ rowFound: true, countValue: 3, oldestAt: "2026-01-01" }),
  { count: 3, oldestAt: "2026-01-01" },
);
push(results, "thread-delete-count", threadDeleteGuardNative({ mode: "count", found: false, count: 2 }), {
  proceed: true,
});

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
  throw new Error(`${report.failed} misc sweep eightyfour case(s) differ. See ${join(outDir, "report.json")}`);
}
