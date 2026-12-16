import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as attentionRegistryOps } from "../src/backend/agent/attention-registry-native";
import { operations as conversationRuntimeOps } from "../src/backend/agent/conversation-runtime-native";
import { operations as providerRuntimeOps } from "../src/backend/agent/provider-runtime-native";
import { operations as mailboxStoreOps } from "../src/backend/mailbox-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-sixtytwo-native-e2e");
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
  "pushed-usage-merge",
  providerRuntimeOps.pushedUsageMergeNative({
    clientMatches: true,
    codexRouteFalse: false,
    pushedFound: true,
    provider: "codex",
    keptLimit: { id: "codex", creditsAvailable: 9 },
    pushedPrimary: { usedPercent: 10 },
    keptPrimary: { usedPercent: 1 },
    pushedSecondary: null,
    keptSecondary: { usedPercent: 2 },
    pushedCreditsPresent: false,
    pushedCredits: null,
  }),
  {
    code: "proceed",
    limit: { id: "codex", creditsAvailable: 9, primary: { usedPercent: 10 }, secondary: { usedPercent: 2 } },
  },
);
push(
  results,
  "forget-agent-plan",
  conversationRuntimeOps.forgetAgentPlanNative({
    agentId: "a1",
    executionEntries: [
      { id: "e1", snapshotAgentId: "a1" },
      { id: "e2", snapshotAgentId: "a2" },
    ],
    threadId: "t1",
    routineSessions: [{ externalThreadId: "x1", owner: "a1" }],
  }),
  { executionIds: ["e1"], routineIds: ["x1"], threadId: "t1" },
);
push(
  results,
  "start-run-empty",
  mailboxStoreOps.startRunGuardsNative({
    variantUser: true,
    nextFound: true,
    firstFromPerson: false,
    firstPlainOwnTask: false,
    startIndex: 0,
  }),
  { code: "empty" },
);
push(
  results,
  "surface-approval-malformed",
  attentionRegistryOps.surfaceApprovalGuardNative({
    threadPresent: true,
    turnPresent: false,
    agentPresent: true,
  }),
  { code: "malformed" },
);
push(
  results,
  "waits-for-person",
  attentionRegistryOps.waitsForPersonNative({
    prompts: [
      {
        agentMatches: true,
        turnMatches: true,
        detachedUndefined: true,
        autoAnswerUndefined: true,
        subagentNotTrue: true,
      },
    ],
    approvals: [],
    takeovers: [],
  }),
  { waits: true },
);
push(
  results,
  "set-snapshot-same-turn",
  conversationRuntimeOps.setSnapshotDecisionNative({
    forgottenThread: false,
    currentActiveMatches: true,
  }),
  { code: "sameActiveTurn" },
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
  throw new Error(`${report.failed} misc sweep sixtytwo case(s) differ. See ${join(outDir, "report.json")}`);
}
