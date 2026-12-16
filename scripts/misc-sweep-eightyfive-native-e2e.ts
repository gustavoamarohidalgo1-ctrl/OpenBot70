import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cancelDecisionNative } from "../src/backend/agent/cli-login-flow-native";
import { operations as conversationReadStoreOps } from "../src/backend/conversation-read-store-native";
import { operations as databaseCoreOps } from "../src/backend/database/database-core-native";
import { operations as mailboxStoreOps } from "../src/backend/mailbox-store-native";
import { abortedDecisionNative } from "../src/backend/pending-server-requests-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-eightyfive-native-e2e");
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

push(results, "cancel-with-message", cancelDecisionNative({ pendingFound: true, messagePresent: true }), {
  code: "withMessage",
});
push(results, "aborted-decision", abortedDecisionNative({ aborted: true }), { aborted: true });
push(results, "stored-sequence-found", databaseCoreOps.storedSequenceDecisionNative({ rowFound: true, seqValue: 42 }), {
  sequence: 42,
});
push(results, "initialize-guard-proceed", conversationReadStoreOps.initializeGuardNative({ threadPresent: true }), {
  proceed: true,
});
push(
  results,
  "outgoing-classification",
  mailboxStoreOps.outgoingClassificationNative({ senderIsAgentSelf: true, onlyToSelf: false }),
  {
    outgoing: true,
  },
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
  throw new Error(`${report.failed} misc sweep eightyfive case(s) differ. See ${join(outDir, "report.json")}`);
}
