import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({ name, pass: native === expected, nativeUsed: native !== undefined });
}
check("tool-call-key", acpHelpersOps.toolCallKeyNative("sess-1", "call-2"), JSON.stringify(["sess-1", "call-2"]));
check("readable-plain", acpHelpersOps.readableToolNameNative("read_file", "files"), "read file");
check("readable-prefixed", acpHelpersOps.readableToolNameNative("files_read_file", "files"), "read file");
check("best-allow", acpHelpersOps.bestPermissionIndexNative(["reject_once", "allow_always", "allow_once"], true), 2);
check("best-reject", acpHelpersOps.bestPermissionIndexNative(["allow_once", "reject_always"], false), 1);
check("best-none", acpHelpersOps.bestPermissionIndexNative(["allow_once"], false), -1);
check("bridge-underscore", acpHelpersOps.namesBridgeToolNative("ns__tool", "ns", "tool"), true);
check("bridge-title", acpHelpersOps.namesBridgeToolNative("Run mcp_ns_tool", "ns", "tool"), true);
check("bridge-no", acpHelpersOps.namesBridgeToolNative("other", "ns", "tool"), false);
check("compact", acpHelpersOps.compactTextNative("a b\tc\nd"), "abcd");
check("output-string", acpHelpersOps.toolOutputTextNative("hello", null), "hello");
check("output-record", acpHelpersOps.toolOutputTextNative(null, "from record"), "from record");
check("output-none", acpHelpersOps.toolOutputTextNative(null, null), "");
check("status-number", acpHelpersOps.dataHttpStatusNative([null, 429, null, null], [null, null, null, null]), 429);
check("status-string", acpHelpersOps.dataHttpStatusNative([null, null, null, null], [null, "503", null, null]), 503);
check("status-none", acpHelpersOps.dataHttpStatusNative([null], [null]), -1);
check("waits-tool", acpHelpersOps.waitsOrPollsNative("sleep", ""), true);
check("waits-command", acpHelpersOps.waitsOrPollsNative("run", "please wait now"), true);
check("waits-no", acpHelpersOps.waitsOrPollsNative("read_file", "cat file"), false);
check(
  "target-named",
  acpHelpersOps.mcpToolCallTargetNative({
    serverName: "GitHub",
    toolName: "search",
    title: "",
    serverNames: ["github", "slack"],
  }),
  "named\0github\0search",
);
check(
  "target-title",
  acpHelpersOps.mcpToolCallTargetNative({
    serverName: null,
    toolName: null,
    title: "Run mcp_github_search_code?",
    serverNames: ["github"],
  }),
  "title\0github\0search_code",
);
check(
  "target-none",
  acpHelpersOps.mcpToolCallTargetNative({ serverName: null, toolName: null, title: "hello", serverNames: ["github"] }),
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
  throw new Error(`${report.failed} acp helpers case(s) differ. See ${join(outDir, "report.json")}`);
}
