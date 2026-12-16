import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CLAUDE_USER_CONFIG_DIR_VARIABLE, claudeUserConfigDirectory } from "../src/backend/claude-user-config";
import { claudeUserConfigDirectoryNative } from "../src/backend/claude-user-config-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-user-config-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_CLAUDE_USER_CONFIG_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_CLAUDE_USER_CONFIG_DISABLED;
  const native = run();
  process.env.OPENBOT_CLAUDE_USER_CONFIG_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_CLAUDE_USER_CONFIG_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const defaultDir = join(homedir(), ".claude");
const cases: Array<{ readonly env: NodeJS.ProcessEnv }> = [
  { env: {} },
  { env: { [CLAUDE_USER_CONFIG_DIR_VARIABLE]: "/custom/dir" } },
  { env: { [CLAUDE_USER_CONFIG_DIR_VARIABLE]: "" } },
  { env: { [CLAUDE_USER_CONFIG_DIR_VARIABLE]: "", CLAUDE_CONFIG_DIR: "/claude/dir" } },
  { env: { CLAUDE_CONFIG_DIR: "/claude/dir" } },
  { env: { CLAUDE_CONFIG_DIR: "" } },
  { env: { [CLAUDE_USER_CONFIG_DIR_VARIABLE]: "/a", CLAUDE_CONFIG_DIR: "/b" } },
];
for (const [index, entry] of cases.entries()) {
  compare(`config-dir-${index}`, () => claudeUserConfigDirectory(entry.env));
}

delete process.env.OPENBOT_CLAUDE_USER_CONFIG_DISABLED;
results.push({
  name: "direct-facade",
  pass:
    claudeUserConfigDirectoryNative({ configured: "/x", claudeDir: "/y", defaultDir }) === "/x" &&
    claudeUserConfigDirectoryNative({ configured: "", claudeDir: "/y", defaultDir }) === "/y" &&
    claudeUserConfigDirectoryNative({ configured: null, claudeDir: null, defaultDir }) === defaultDir &&
    claudeUserConfigDirectoryNative({ configured: null, claudeDir: "", defaultDir }) === "",
});
process.env.OPENBOT_CLAUDE_USER_CONFIG_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass: claudeUserConfigDirectoryNative({ configured: "/x", claudeDir: null, defaultDir }) === undefined,
});
delete process.env.OPENBOT_CLAUDE_USER_CONFIG_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} claude-user-config case(s) differ. See ${join(outDir, "report.json")}`);
}
