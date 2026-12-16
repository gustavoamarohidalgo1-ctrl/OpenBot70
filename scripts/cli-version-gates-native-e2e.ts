import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  antigravityHasUsageCommand,
  antigravityReportsUsage,
  antigravityTakesStateFolders,
  claudeTakesPromptSnapshotFlag,
  codexTakesDynamicSubagentTools,
  codexTakesMcpToolListChanged,
} from "../src/backend/cli";
import { operations as cliVersionGatesOps } from "../src/backend/cli-version-gates-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "cli-version-gates-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Gate {
  readonly name: string;
  readonly wired: (version: string) => boolean;
  readonly native: (version: string) => boolean | undefined;
}

const gates: Gate[] = [
  {
    name: "claude-prompt-snapshot",
    wired: claudeTakesPromptSnapshotFlag,
    native: cliVersionGatesOps.claudeTakesPromptSnapshotFlagNative,
  },
  {
    name: "codex-dynamic-subagent",
    wired: codexTakesDynamicSubagentTools,
    native: cliVersionGatesOps.codexTakesDynamicSubagentToolsNative,
  },
  {
    name: "codex-mcp-tool-list",
    wired: codexTakesMcpToolListChanged,
    native: cliVersionGatesOps.codexTakesMcpToolListChangedNative,
  },
  {
    name: "antigravity-state-folders",
    wired: antigravityTakesStateFolders,
    native: cliVersionGatesOps.antigravityTakesStateFoldersNative,
  },
  {
    name: "antigravity-reports-usage",
    wired: antigravityReportsUsage,
    native: cliVersionGatesOps.antigravityReportsUsageNative,
  },
  {
    name: "antigravity-usage-command",
    wired: antigravityHasUsageCommand,
    native: cliVersionGatesOps.antigravityHasUsageCommandNative,
  },
];

const versions: string[] = [
  "0.0.0",
  "1.5.2",
  "1.5.3",
  "1.5.16",
  "1.5.22",
  "1.5",
  "2.1.262",
  "2.1.263",
  "2.1.264",
  "0.162.0",
  "0.164.0",
  "abc",
  "",
  "1.5.",
];
const results: CaseResult[] = [];
for (const gate of gates) {
  for (const version of versions) {
    process.env.OPENBOT_CLI_VERSION_GATES_DISABLED = "1";
    const expected = gate.wired(version);
    delete process.env.OPENBOT_CLI_VERSION_GATES_DISABLED;
    const native = gate.native(version);
    const wired = gate.wired(version);
    process.env.OPENBOT_CLI_VERSION_GATES_DISABLED = "1";
    const fallback = gate.wired(version);
    delete process.env.OPENBOT_CLI_VERSION_GATES_DISABLED;
    const pass = wired === expected && fallback === expected && native === expected;
    results.push({ name: `${gate.name}-${version}`, pass, nativeUsed: native !== undefined });
  }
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
  throw new Error(`${report.failed} cli version gates case(s) differ. See ${join(outDir, "report.json")}`);
}
