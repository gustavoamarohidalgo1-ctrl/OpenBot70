import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as agentServiceOps } from "../src/backend/agent-service-native";
import { operations as conversationReadStoreOps } from "../src/backend/conversation-read-store-native";
import { rosterReplaceDecisionNative } from "../src/backend/database/agent-roster-native";
import { operations as piRpcOps } from "../src/backend/pi-rpc-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-seventyone-native-e2e");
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

push(results, "roster-write-changed", rosterReplaceDecisionNative({ uniqueIds: true }), { code: "writeChanged" });
push(results, "transform-stalled", piRpcOps.transformErrorBranchNative({ hint: "stalled" }), { branch: "stalled" });
push(
  results,
  "unread-state-ok",
  conversationReadStoreOps.unreadStateDecisionNative({
    firstRowFound: true,
    rowValid: true,
    unreadCount: 4,
    firstMessageId: "m9",
  }),
  { code: "ok", unreadCount: 4, firstUnreadMessageId: "m9" },
);
push(
  results,
  "retry-models-select",
  agentServiceOps.retryModelsSelectNative({
    choices: [
      {
        provider: "claude",
        model: "m1",
        providerAccountId: null,
        sameAsCurrent: true,
        usageReady: true,
        workspaceOnlyUnavailable: false,
      },
      {
        provider: "claude",
        model: "m2",
        providerAccountId: null,
        sameAsCurrent: false,
        usageReady: true,
        workspaceOnlyUnavailable: false,
      },
      {
        provider: "claude",
        model: "m2",
        providerAccountId: null,
        sameAsCurrent: false,
        usageReady: true,
        workspaceOnlyUnavailable: false,
      },
    ],
    defaultAccountId: "default",
    workspaceEnforced: false,
    limit: 2,
  }),
  { indices: [1] },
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
  throw new Error(`${report.failed} misc sweep seventyone case(s) differ. See ${join(outDir, "report.json")}`);
}
