import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeExcludedWriteMessageNative } from "../src/backend/claude-excluded-message-native";
import { claudeExcludedWriteMessage } from "../src/backend/claude-workspace-sandbox";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-excluded-message-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly path: string;
}

const cases: Case[] = [
  { name: "simple", path: "/home/user/secrets" },
  { name: "empty", path: "" },
  { name: "unicode", path: "/home/café/日本" },
  { name: "spaces", path: "my folder/sub dir" },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_CLAUDE_EXCLUDED_MESSAGE_DISABLED = "1";
  const expected = claudeExcludedWriteMessage(entry.path);
  delete process.env.OPENBOT_CLAUDE_EXCLUDED_MESSAGE_DISABLED;
  const native = claudeExcludedWriteMessageNative(entry.path);
  const wired = claudeExcludedWriteMessage(entry.path);
  process.env.OPENBOT_CLAUDE_EXCLUDED_MESSAGE_DISABLED = "1";
  const fallback = claudeExcludedWriteMessage(entry.path);
  delete process.env.OPENBOT_CLAUDE_EXCLUDED_MESSAGE_DISABLED;
  const pass = wired === expected && fallback === expected && native === expected;
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} claude excluded message case(s) differ. See ${join(outDir, "report.json")}`);
}
