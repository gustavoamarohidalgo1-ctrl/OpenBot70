import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMPUTER_USE_MCP_SERVER_NAME } from "@openbot/contracts/ipc";
import { piComputerUseGuideStep, piMcpServerName } from "../src/backend/pi-mcp-names";
import { piComputerUseGuideStepNative, piMcpServerNameNative } from "../src/backend/pi-mcp-names-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "pi-mcp-names-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly kind: "external" | "local";
  readonly serverName: string;
}

const cases: Case[] = [
  { name: "external-computer-use", kind: "external", serverName: COMPUTER_USE_MCP_SERVER_NAME },
  { name: "local-computer-use", kind: "local", serverName: COMPUTER_USE_MCP_SERVER_NAME },
  { name: "external-github", kind: "external", serverName: "github" },
  { name: "local-github", kind: "local", serverName: "github" },
  { name: "external-empty", kind: "external", serverName: "" },
  { name: "local-empty", kind: "local", serverName: "" },
  { name: "dotted-name", kind: "local", serverName: "my.server-1" },
  { name: "colon-name", kind: "external", serverName: "a:b:c" },
  { name: "unicode-name", kind: "external", serverName: "café-日本" },
  { name: "emoji-name", kind: "local", serverName: "🚀server" },
  { name: "spaces-newline", kind: "external", serverName: "a b\nc" },
  { name: "quotes-backslash", kind: "local", serverName: 'a"b\\c' },
  { name: "long-name", kind: "external", serverName: "x".repeat(5000) },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_PI_MCP_NAMES_DISABLED = "1";
  const expected = piMcpServerName(entry.kind, entry.serverName);
  delete process.env.OPENBOT_PI_MCP_NAMES_DISABLED;
  const native = piMcpServerNameNative(entry.kind, entry.serverName);
  const wired = piMcpServerName(entry.kind, entry.serverName);
  process.env.OPENBOT_PI_MCP_NAMES_DISABLED = "1";
  const fallback = piMcpServerName(entry.kind, entry.serverName);
  delete process.env.OPENBOT_PI_MCP_NAMES_DISABLED;
  const pass = wired === expected && fallback === expected && native === expected;
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
}

process.env.OPENBOT_PI_MCP_NAMES_DISABLED = "1";
const guideExpected = piComputerUseGuideStep();
delete process.env.OPENBOT_PI_MCP_NAMES_DISABLED;
const guideNative = piComputerUseGuideStepNative();
const guideWired = piComputerUseGuideStep();
process.env.OPENBOT_PI_MCP_NAMES_DISABLED = "1";
const guideFallback = piComputerUseGuideStep();
delete process.env.OPENBOT_PI_MCP_NAMES_DISABLED;
results.push({
  name: "guide-step",
  pass: guideWired === guideExpected && guideFallback === guideExpected && guideNative === guideExpected,
  nativeUsed: guideNative !== undefined,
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
  throw new Error(`${report.failed} pi mcp names case(s) differ. See ${join(outDir, "report.json")}`);
}
