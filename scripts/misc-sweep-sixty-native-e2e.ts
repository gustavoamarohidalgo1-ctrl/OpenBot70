import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";
import { operations as attentionRegistryOps } from "../src/backend/agent/attention-registry-native";
import { operations as mailboxStoreOps } from "../src/backend/mailbox-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-sixty-native-e2e");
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
  "background-skip",
  acpHelpersOps.backgroundEntriesNative({
    skipUntilActive: true,
    freshCount: 3,
    taskTurnsPresent: true,
    openToolItemsPresent: false,
    hasAdded: false,
  }),
  { code: "skipMarkShown" },
);
push(
  results,
  "mcp-bridge",
  acpHelpersOps.mcpFailureDecisionNative({
    serverFound: true,
    bridgeHasServer: true,
    kindText: "timeout",
  }),
  { code: "bridge" },
);
push(
  results,
  "event-reply-retry",
  acpHelpersOps.eventReplyDecisionNative({
    failurePresent: false,
    isStateUpdate: false,
    textPresent: true,
    eventFound: true,
    eventFailureNull: true,
  }),
  { applyFailure: false, isReply: true, retryBranch: true },
);
push(
  results,
  "stored-files-plan",
  mailboxStoreOps.listStoredFilesNative({
    deliveries: [{ messageId: "m1", recipientAgentId: "a9" }],
    messages: [
      {
        id: "m1",
        createdAt: 100,
        senderKind: "user",
        senderAgentId: null,
        files: [
          { deleted: false, summary: { id: "f1" }, path: "/tmp/f1" },
          { deleted: true, summary: { id: "f2" }, path: "/tmp/f2" },
        ],
      },
    ],
  }),
  {
    files: [
      {
        attachment: { id: "f1" },
        path: "/tmp/f1",
        source: "attachment",
        messageId: "m1",
        agentId: "a9",
        createdAt: 100,
      },
    ],
  },
);
push(
  results,
  "cancel-expire",
  attentionRegistryOps.cancelRequestDecisionNative({
    promptForClient: true,
    promptDetached: false,
    providerStoppedWaiting: false,
    detachOk: false,
    approvalPresent: true,
    takeovers: [{ matches: true, detached: false, released: false }],
  }),
  { promptAction: "expire", approvalPresent: true, takeoverActions: ["resolveCancel"], changed: true },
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
  throw new Error(`${report.failed} misc sweep sixty case(s) differ. See ${join(outDir, "report.json")}`);
}
