import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-4-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => canonical(entry)).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
const results: CaseResult[] = [];
const startupText = claudeHelpersOps.claudeMcpStartupNative(
  [
    { name: "github", status: "pending", signInDiagnostic: false },
    { name: "slack", status: "failed", signInDiagnostic: false },
    { name: "docs", status: "failed", signInDiagnostic: true },
    { name: "other", status: "failed", signInDiagnostic: false },
  ],
  ["github", "slack", "docs"],
);
results.push({
  name: "mcp-startup",
  pass: canonical(startupText ? JSON.parse(startupText) : startupText) === canonical({ pending: 1, failed: ["slack"] }),
  nativeUsed: startupText !== undefined,
});
const failedServers = claudeHelpersOps.failedClaudeMcpServersNative([
  { name: "github", status: "failed" },
  { name: "slack", status: "connected" },
  { name: "", status: "failed" },
]);
results.push({
  name: "failed-servers",
  pass: JSON.stringify(failedServers) === JSON.stringify(["github"]),
  nativeUsed: failedServers !== undefined,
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
  throw new Error(`${report.failed} claude helpers 4 case(s) differ. See ${join(outDir, "report.json")}`);
}
