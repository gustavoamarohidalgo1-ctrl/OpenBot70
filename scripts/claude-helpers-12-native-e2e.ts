import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps, claudeTurnModelUsageNative } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-12-native-e2e");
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
function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({ name, pass: canonical(native) === canonical(expected), nativeUsed: native !== undefined });
}
check(
  "gateway-filtered",
  parseNative(
    claudeHelpersOps.withoutReplacedGatewayNative(
      { env: { KEEP: "1", ANTHROPIC_API_KEY: "x", ANTHROPIC_BASE_URL: "u" }, other: 2 },
      true,
      ["ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY"],
    ),
  ),
  { other: 2, env: { KEEP: "1" } },
);
check(
  "gateway-all-removed",
  parseNative(
    claudeHelpersOps.withoutReplacedGatewayNative({ env: { ANTHROPIC_API_KEY: "x" }, other: 2 }, true, [
      "ANTHROPIC_API_KEY",
    ]),
  ),
  { other: 2 },
);
check(
  "gateway-no-base",
  parseNative(claudeHelpersOps.withoutReplacedGatewayNative({ env: { KEEP: "1" } }, false, ["KEEP"])),
  {
    env: { KEEP: "1" },
  },
);
check("gateway-no-env", parseNative(claudeHelpersOps.withoutReplacedGatewayNative({ other: 1 }, true, ["KEEP"])), {
  other: 1,
});
check("process-exited", claudeHelpersOps.claudeProcessExitedNative([null, "other", "process_killed_by_signal"]), true);
check("process-not-exited", claudeHelpersOps.claudeProcessExitedNative([null, "other"]), false);
check(
  "background-task",
  parseNative(
    claudeHelpersOps.claudeBackgroundTaskNative(
      { task_id: "t1", task_type: "local_bash", description: "  build   the\n thing  " },
      160,
    ),
  ),
  [{ id: "t1", type: "local_bash", description: "build the thing" }],
);
check("background-none", parseNative(claudeHelpersOps.claudeBackgroundTaskNative({ task_type: "x" }, 160)), []);
check(
  "step-target-read",
  parseNative(claudeHelpersOps.claudeStepTargetNative("Read", { file_path: "/tmp/a.ts" }, 10)),
  {
    path: "/tmp/a.ts",
  },
);
check(
  "step-target-grep",
  parseNative(claudeHelpersOps.claudeStepTargetNative("Grep", { pattern: "needle", file_path: "/tmp/a.ts" }, 10)),
  { pattern: "needle" },
);
check(
  "step-target-other",
  parseNative(claudeHelpersOps.claudeStepTargetNative("Bash", { file_path: "/tmp/a.ts" }, 10)),
  {},
);
check(
  "turn-error-external",
  claudeHelpersOps.claudeTurnErrorNative("Invalid API key · fix external API key", false, false, false, false),
  "externalKey",
);
check(
  "turn-error-credit-api",
  claudeHelpersOps.claudeTurnErrorNative("credit balance too low", true, false, true, false),
  "apiKeyNoCredit",
);
check(
  "turn-error-credit-account",
  claudeHelpersOps.claudeTurnErrorNative("Credit balance is too low", false, true, true, false),
  "accountNoCredit",
);
check(
  "turn-error-blocked",
  claudeHelpersOps.claudeTurnErrorNative("403 sorry, you have been blocked by cloudflare", false, false, true, false),
  "blocked",
);
check(
  "turn-error-signin",
  claudeHelpersOps.claudeTurnErrorNative("not logged in · please run /login", false, false, true, false),
  "signInExpired",
);
check(
  "turn-error-raw",
  claudeHelpersOps.claudeTurnErrorNative("something else broke", false, false, true, false),
  "raw",
);
check(
  "tool-results",
  parseNative(
    claudeHelpersOps.messageToolResultsNative({
      content: [
        { type: "tool_result", tool_use_id: "u1", content: "done", is_error: true },
        { type: "text", text: "skip" },
        { type: "tool_result", tool_use_id: "u2", content: [{ text: "a" }, { text: "b" }] },
      ],
    }),
  ),
  [
    { id: "u1", text: "done", isError: true },
    { id: "u2", text: "a\nb", isError: false },
  ],
);
check("fast-mode-free", claudeHelpersOps.claudeFastModeWarningNative("free"), "notOnPlan");
check("fast-mode-pending", claudeHelpersOps.claudeFastModeWarningNative("pending"), "");
check("fast-mode-unknown", claudeHelpersOps.claudeFastModeWarningNative("whatever"), "unavailable");
check(
  "sign-in-settings",
  parseNative(
    claudeHelpersOps.claudeSignInSettingsNative({
      apiKeyHelper: "helper",
      awsAuthRefresh: "",
      forceLoginMethod: "claudeai",
      forceLoginOrgUUID: ["o1", "o2"],
      env: { KEEP: "1", DROP: 3 },
      other: "ignored",
    }),
  ),
  { apiKeyHelper: "helper", forceLoginMethod: "claudeai", forceLoginOrgUUID: ["o1", "o2"], env: { KEEP: "1" } },
);
check(
  "turn-model-usage",
  parseNative(
    claudeTurnModelUsageNative([
      { model: "m1", usage: { input_tokens: 10, output_tokens: 5 } },
      { model: "m1", usage: { input_tokens: "bad", output_tokens: 7 } },
      { model: "m2", usage: null },
    ]),
  ),
  {
    m1: {
      inputTokens: null,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      outputTokens: 12,
      requests: [
        { inputTokens: 10, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 5 },
        { inputTokens: null, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 7 },
      ],
    },
  },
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
  throw new Error(`${report.failed} claude helpers 12 case(s) differ. See ${join(outDir, "report.json")}`);
}
