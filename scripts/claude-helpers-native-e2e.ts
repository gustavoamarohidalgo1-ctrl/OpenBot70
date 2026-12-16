import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const DIAGNOSTIC = "[ede_diagnostic] result_type=assistant last_content_type=advisor_tool_result stop_reason=end_turn";
const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({ name, pass: native === expected, nativeUsed: native !== undefined });
}
check("model-kept", claudeHelpersOps.normalizeClaudeModelNative("claude-opus-4", "claude-default"), "claude-opus-4");
check("model-defaulted", claudeHelpersOps.normalizeClaudeModelNative("gpt-5", "claude-default"), "claude-default");
check("effort-known", claudeHelpersOps.normalizeClaudeEffortNative("max"), "max");
check("effort-unknown", claudeHelpersOps.normalizeClaudeEffortNative("turbo"), "high");
check("uuid-valid", claudeHelpersOps.isUuidNative("550e8400-e29b-41d4-a716-446655440000"), true);
check("uuid-version9", claudeHelpersOps.isUuidNative("550e8400-e29b-91d4-a716-446655440000"), false);
check("uuid-short", claudeHelpersOps.isUuidNative("abc"), false);
check("auto-on", claudeHelpersOps.isClaudeAutoToolSearchNative("auto"), true);
check("auto-percent", claudeHelpersOps.isClaudeAutoToolSearchNative("auto:50"), true);
check("auto-percent-zero", claudeHelpersOps.isClaudeAutoToolSearchNative("auto:0"), false);
check("auto-percent-junk", claudeHelpersOps.isClaudeAutoToolSearchNative("auto:abc"), true);
check("auto-off", claudeHelpersOps.isClaudeAutoToolSearchNative("off"), false);
check(
  "host-custom",
  claudeHelpersOps.customClaudeApiHostNative("https://proxy.example.com:8443/v1"),
  "proxy.example.com",
);
check("host-anthropic", claudeHelpersOps.customClaudeApiHostNative("https://api.anthropic.com/v1"), "");
check("host-invalid", claudeHelpersOps.customClaudeApiHostNative("not a url"), "");
check("advisor-hit", claudeHelpersOps.endedOnAdvisorResultNative("error", [DIAGNOSTIC]), true);
check("advisor-success", claudeHelpersOps.endedOnAdvisorResultNative("success", [DIAGNOSTIC]), false);
check("advisor-other", claudeHelpersOps.endedOnAdvisorResultNative("error", ["boom"]), false);
const excludes = claudeHelpersOps.claudeWorkspaceInstructionExcludesNative("/work", ["CLAUDE.md", "rules/**"]);
results.push({
  name: "excludes",
  pass: JSON.stringify(excludes) === JSON.stringify(["/work/CLAUDE.md", "/work/rules/??"]),
  nativeUsed: excludes !== undefined,
});
const taken = claudeHelpersOps.takenMessageIdsNative(["u1", "u2"], "u3");
results.push({
  name: "taken-listed",
  pass: JSON.stringify(taken) === JSON.stringify(["u1", "u2"]),
  nativeUsed: taken !== undefined,
});
const takenSingle = claudeHelpersOps.takenMessageIdsNative([], "u3");
results.push({
  name: "taken-single",
  pass: JSON.stringify(takenSingle) === JSON.stringify(["u3"]),
  nativeUsed: takenSingle !== undefined,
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
  throw new Error(`${report.failed} claude helpers case(s) differ. See ${join(outDir, "report.json")}`);
}
