import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as turnLifecycleOps } from "../src/backend/agent/turn-lifecycle-native";
import { operations as browserLocationOps } from "../src/backend/browser-location-native";
import { operations as conversationReadStoreOps } from "../src/backend/conversation-read-store-native";
import { operations as mailboxStoreOps } from "../src/backend/mailbox-store-native";
import { requireConnectionDecisionNative } from "../src/backend/messaging/messaging-service-native";
import { streamDeltaHeldNative } from "../src/backend/muse-client-native";
import { operations as museDaemonClientOps } from "../src/backend/muse-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-eightyseven-native-e2e");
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
  "call-now-closed",
  museDaemonClientOps.callNowGuardNative({ childPresent: true, exitCodePresent: true, stdinPresent: true }),
  { closed: true },
);
push(results, "stream-delta-held", streamDeltaHeldNative({ text: "hello secret", secrets: ["secret123"] }), {
  held: 6,
});
push(
  results,
  "require-connection-discord",
  requireConnectionDecisionNative({ recordFound: false, platform: "discord" }),
  { code: "discord" },
);
push(
  results,
  "plain-own-task-report",
  mailboxStoreOps.plainOwnTaskReportNative({
    message: {
      senderTaskId: "task1",
      sender: { kind: "agent", agentId: "a1" },
      expectsReply: false,
      replyToMessageId: null,
    },
    delivery: { id: "d1", recipientAgentId: "a1" },
    idempotency: {},
    restartedPrefix: "restarted-result:",
  }),
  { plain: true },
);
push(
  results,
  "state-from-database-known",
  conversationReadStoreOps.stateFromDatabaseDecisionNative({
    inTransaction: false,
    memoMatches: true,
    knownFound: true,
  }),
  { code: "knownHit" },
);
push(
  results,
  "decide-settle-only",
  browserLocationOps.decideDecisionNative({
    stateFound: true,
    pendingMatches: true,
    allowed: false,
    alwaysOwnerPresent: true,
  }),
  { code: "settleOnly" },
);
push(
  results,
  "teammate-background-works",
  turnLifecycleOps.teammateWorksInBackgroundNative({
    entries: [
      {
        interim: true,
        requests: [{ senderIsAgent: true, senderMatches: true, senderTaskMatches: true }],
      },
    ],
  }),
  { works: true },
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
  throw new Error(`${report.failed} misc sweep eightyseven case(s) differ. See ${join(outDir, "report.json")}`);
}
