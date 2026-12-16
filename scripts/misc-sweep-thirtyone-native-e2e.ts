import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpSignInOps } from "../src/backend/acp-sign-in-native";
import { operations as modelToolsOps } from "../src/backend/agent/model-tools-native";
import { matchPlaceholdersNative } from "../src/backend/agent-data/agent-database-rules-native";
import { keepWindowsVersionReadNative } from "../src/backend/cli-native";
import { emptySearchPageNative } from "../src/backend/database/conversation-queries-native";
import { operations as opencodeConfigOps } from "../src/backend/opencode-config-native";
import { piSkillReadNoteNative } from "../src/backend/pi-server-keys-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-thirtyone-native-e2e");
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
  "skill-read-note",
  piSkillReadNoteNative({ guideUri: "GUIDE", serverName: "srv" }),
  " is an MCP resource, not a file, so read cannot open it. Load read_mcp_resource with tool_search, then call it with this uri and the server that lists it. The Computer Use guide GUIDE is on server srv.",
);
push(results, "empty-search-page", emptySearchPageNative(), { results: [], total: 0, nextCursor: null });
push(
  results,
  "keep-windows-version-read",
  keepWindowsVersionReadNative({
    entries: [
      { key: "old", readAt: 1000 },
      { key: "new", readAt: 9000 },
    ],
    now: 10000,
    reuseMs: 5000,
  }),
  ["old"],
);
push(results, "require-runnable-provider-throws", modelToolsOps.requireRunnableProviderNative(false), true);
push(results, "require-runnable-provider-ok", modelToolsOps.requireRunnableProviderNative(true), false);
push(
  results,
  "require-runnable-change",
  modelToolsOps.requireRunnableChangeNative({
    providerDefined: true,
    modelDefined: true,
    sameProviderModel: false,
    canRun: false,
  }),
  true,
);
push(
  results,
  "require-runnable-change-same",
  modelToolsOps.requireRunnableChangeNative({
    providerDefined: true,
    modelDefined: true,
    sameProviderModel: true,
    canRun: false,
  }),
  false,
);
push(results, "match-placeholders-ok", matchPlaceholdersNative({ expectedNull: false, expected: 2, paramCount: 2 }), {
  ok: true,
});
push(results, "match-placeholders-bad", matchPlaceholdersNative({ expectedNull: false, expected: 1, paramCount: 3 }), {
  ok: false,
  message: "This statement has 1 ? placeholder, but params has 3 values. Give one value for each ? in order.",
});
push(
  results,
  "match-placeholders-null",
  matchPlaceholdersNative({ expectedNull: true, expected: null, paramCount: 9 }),
  { ok: true },
);
push(
  results,
  "server-text-details",
  acpSignInOps.serverTextNative({ isRecord: true, detailsIsString: true, details: "detail text", message: "msg" }),
  "detail text",
);
push(
  results,
  "server-text-message",
  acpSignInOps.serverTextNative({ isRecord: true, detailsIsString: false, details: null, message: "msg" }),
  "msg",
);
push(
  results,
  "server-text-none",
  acpSignInOps.serverTextNative({ isRecord: false, detailsIsString: false, details: null, message: null }),
  null,
);
push(
  results,
  "opencode-config-env",
  opencodeConfigOps.openCodeConfigEnvNative({ envName: "OPENCODE_CONFIG_CONTENT", configText: '{"a":1}' }),
  { OPENCODE_CONFIG_CONTENT: '{"a":1}' },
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
  throw new Error(`${report.failed} misc sweep thirtyone case(s) differ. See ${join(outDir, "report.json")}`);
}
