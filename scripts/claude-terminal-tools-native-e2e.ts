import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  channelToolNamesNative,
  claudeTerminalToolsNative,
  terminalToolRefusalNative,
} from "../src/backend/claude-terminal-tools-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-terminal-tools-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const channelTools = ["mcp__openbot__channel_result", "mcp__openbot__channel_reply"];
const results: CaseResult[] = [];
const toolsOff = claudeTerminalToolsNative(false, "mcp__openbot__routine_no_update", channelTools);
const toolsOn = claudeTerminalToolsNative(true, "mcp__openbot__routine_no_update", channelTools);
results.push({
  name: "terminal-tools-off",
  pass: JSON.stringify(toolsOff) === JSON.stringify(["mcp__openbot__routine_no_update"]),
  nativeUsed: toolsOff !== undefined,
});
results.push({
  name: "terminal-tools-on",
  pass: JSON.stringify(toolsOn) === JSON.stringify(["mcp__openbot__routine_no_update", ...channelTools]),
  nativeUsed: toolsOn !== undefined,
});
const kept = channelToolNamesNative(["channel_result", "ask_user", "channel_reply"], channelTools);
results.push({
  name: "channel-names",
  pass: JSON.stringify(kept) === JSON.stringify(["channel_result", "channel_reply"]),
  nativeUsed: kept !== undefined,
});
const refusalCases: { name: string; fields: Parameters<typeof terminalToolRefusalNative>[0]; expected: boolean }[] = [
  {
    name: "wrong-namespace",
    fields: { isOpenBot: false, isTerminal: true, parsedOk: true, isNoUpdate: false, status: null, accepted: false },
    expected: false,
  },
  {
    name: "not-terminal",
    fields: { isOpenBot: true, isTerminal: false, parsedOk: true, isNoUpdate: false, status: null, accepted: false },
    expected: false,
  },
  {
    name: "unparsed",
    fields: { isOpenBot: true, isTerminal: true, parsedOk: false, isNoUpdate: false, status: null, accepted: false },
    expected: false,
  },
  {
    name: "no-update-quiet",
    fields: { isOpenBot: true, isTerminal: true, parsedOk: true, isNoUpdate: true, status: "quiet", accepted: null },
    expected: false,
  },
  {
    name: "no-update-shown",
    fields: { isOpenBot: true, isTerminal: true, parsedOk: true, isNoUpdate: true, status: "shown", accepted: null },
    expected: true,
  },
  {
    name: "declined",
    fields: { isOpenBot: true, isTerminal: true, parsedOk: true, isNoUpdate: false, status: null, accepted: false },
    expected: true,
  },
  {
    name: "accepted",
    fields: { isOpenBot: true, isTerminal: true, parsedOk: true, isNoUpdate: false, status: null, accepted: true },
    expected: false,
  },
];
for (const entry of refusalCases) {
  const native = terminalToolRefusalNative(entry.fields);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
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
  throw new Error(`${report.failed} claude terminal tools case(s) differ. See ${join(outDir, "report.json")}`);
}
