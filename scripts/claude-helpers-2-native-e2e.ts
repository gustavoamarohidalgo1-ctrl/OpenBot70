import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-2-native-e2e");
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
  return text === undefined || text === "" ? text : JSON.parse(text);
}
const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({ name, pass: canonical(native) === canonical(expected), nativeUsed: native !== undefined });
}
check("pushed-ok", parseNative(claudeHelpersOps.claudePushedWindowNative(0.5, 1700000000, 300)), {
  usedPercent: 50,
  windowDurationMins: 300,
  resetsAt: 1700000000,
});
check("pushed-negative", claudeHelpersOps.claudePushedWindowNative(-1, null, 300), "");
check("pushed-missing", claudeHelpersOps.claudePushedWindowNative(null, null, 300), "");
check("usage-ok", parseNative(claudeHelpersOps.claudeUsageWindowNative(42, 1700000000000, 10080)), {
  usedPercent: 42,
  windowDurationMins: 10080,
  resetsAt: 1700000000,
});
check("usage-no-reset", parseNative(claudeHelpersOps.claudeUsageWindowNative(42, null, 300)), {
  usedPercent: 42,
  windowDurationMins: 300,
  resetsAt: null,
});
check("usage-missing", claudeHelpersOps.claudeUsageWindowNative(null, 1700000000000, 300), "");
check(
  "refusal-api-error",
  parseNative(
    claudeHelpersOps.claudeUsageLimitRefusalNative({
      apiError: "usage_limit_reached",
      infoStatus: null,
      resetsAt: 1700000000,
    }),
  ),
  { resetsAt: 1700000000 },
);
check(
  "refusal-rejected",
  parseNative(
    claudeHelpersOps.claudeUsageLimitRefusalNative({ apiError: "other", infoStatus: "rejected", resetsAt: null }),
  ),
  { resetsAt: null },
);
check(
  "refusal-none",
  claudeHelpersOps.claudeUsageLimitRefusalNative({ apiError: "other", infoStatus: null, resetsAt: null }),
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
  throw new Error(`${report.failed} claude helpers 2 case(s) differ. See ${join(outDir, "report.json")}`);
}
