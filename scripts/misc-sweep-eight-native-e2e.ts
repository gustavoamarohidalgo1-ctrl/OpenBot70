import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { historyStateRowsNative } from "../src/backend/claude-history-native";
import { messageIdNeedleNative } from "../src/backend/database/deleted-thread-messages-native";
import { operations as grokClientOps } from "../src/backend/grok-client-native";
import { operations as mailboxStoreOps } from "../src/backend/mailbox-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-eight-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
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
  "history-state-rows",
  parsed(
    historyStateRowsNative({
      identity: { dev: 1, ino: 2, size: 300, mtimeMs: 4000.5, prefixHash: "abc" },
      scanOffset: 128,
      scanHash: "def",
    }),
  ),
  [
    ["dev", "1"],
    ["ino", "2"],
    ["size", "300"],
    ["mtime_ms", "4000.5"],
    ["prefix_hash", "abc"],
    ["scan_offset", "128"],
    ["scan_hash", "def"],
  ],
);
push(results, "needle-plain", messageIdNeedleNative("msg-123"), "msg-123");
push(results, "needle-quoted-id", messageIdNeedleNative('we"ird'), 'we\\"ird');
push(results, "near-weekly", grokClientOps.nearWeeklyDurationNative(10080), true);
push(results, "near-weekly-off", grokClientOps.nearWeeklyDurationNative(5000), false);
push(
  results,
  "place-open-create",
  parsed(
    mailboxStoreOps.placeOpenDeliveryDecisionNative({
      isActive: true,
      hasOpen: false,
      status: "failed",
      turnId: "turn-1",
      hasPrevious: false,
      previousTurnId: null,
    }),
  ),
  { openAction: "create", failedAction: "set", failedTurnId: "turn-1" },
);
push(
  results,
  "place-open-clear",
  parsed(
    mailboxStoreOps.placeOpenDeliveryDecisionNative({
      isActive: false,
      hasOpen: true,
      status: "completed",
      turnId: "turn-1",
      hasPrevious: true,
      previousTurnId: "turn-0",
    }),
  ),
  { openAction: "delete", failedAction: "clear", failedTurnId: null },
);
push(
  results,
  "extend-kept-reuse",
  parsed(mailboxStoreOps.extendKeptIndexDecisionNative({ sameSource: true, keptLength: 2, sourceLength: 5 })),
  { mode: "reuse", startIndex: 2 },
);
push(
  results,
  "extend-kept-return",
  parsed(mailboxStoreOps.extendKeptIndexDecisionNative({ sameSource: true, keptLength: 5, sourceLength: 5 })),
  { mode: "return", startIndex: 5 },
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
  throw new Error(`${report.failed} misc sweep eight case(s) differ. See ${join(outDir, "report.json")}`);
}
