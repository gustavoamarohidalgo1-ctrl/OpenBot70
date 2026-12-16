import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-labels-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: JSON.stringify(native) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
  });
}
check(
  "client-labels-key",
  parseNative(
    claudeHelpersOps.withClaudeClientLabelsNative(
      { PATH: "/bin", ANTHROPIC_API_KEY: "k" },
      { CLAUDE_CODE_ENTRYPOINT: "sdk-ts", OTHER: "1" },
      true,
    ),
  ),
  { PATH: "/bin", ANTHROPIC_API_KEY: "k", CLAUDE_CODE_ENTRYPOINT: "sdk-ts", OTHER: "1" },
);
check(
  "client-labels-no-key",
  parseNative(claudeHelpersOps.withClaudeClientLabelsNative({ PATH: "/bin" }, { OTHER: "1" }, false)),
  {
    PATH: "/bin",
    OTHER: "1",
  },
);
check(
  "completed-input",
  parseNative(claudeHelpersOps.completedToolInputNative({ skill: "pdf", command: "ls", other: 1, path: "/tmp" })),
  { skill: "pdf", command: "ls", path: "/tmp" },
);
check("completed-input-empty", parseNative(claudeHelpersOps.completedToolInputNative({ other: 1 })), {});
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
  throw new Error(`${report.failed} claude labels case(s) differ. See ${join(outDir, "report.json")}`);
}
