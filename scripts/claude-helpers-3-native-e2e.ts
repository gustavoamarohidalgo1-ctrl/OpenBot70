import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-3-native-e2e");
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
function check(name: string, native: unknown, expected: unknown): void {
  results.push({ name, pass: canonical(native) === canonical(expected), nativeUsed: native !== undefined });
}
check(
  "larger-usage",
  claudeHelpersOps.withLargerOutputNative({
    usageIsRecord: true,
    usageOutput: 100,
    otherIsRecord: true,
    otherOutput: 50,
  }),
  "usage",
);
check(
  "larger-other",
  claudeHelpersOps.withLargerOutputNative({
    usageIsRecord: true,
    usageOutput: 10,
    otherIsRecord: true,
    otherOutput: 50,
  }),
  "merged",
);
check(
  "larger-no-other",
  claudeHelpersOps.withLargerOutputNative({
    usageIsRecord: true,
    usageOutput: 10,
    otherIsRecord: false,
    otherOutput: null,
  }),
  "usage",
);
check(
  "larger-no-usage",
  claudeHelpersOps.withLargerOutputNative({
    usageIsRecord: false,
    usageOutput: null,
    otherIsRecord: true,
    otherOutput: 50,
  }),
  "null",
);
const primary = JSON.stringify({ usedPercent: 10, windowDurationMins: 300, resetsAt: 1700000000 });
const assembled = claudeHelpersOps.claudeRateLimitsNative({ available: true, primary, secondary: null });
check("rate-limits-assembled", assembled ? JSON.parse(assembled) : assembled, {
  rateLimits: {
    limitId: "claude",
    primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 1700000000 },
    secondary: null,
  },
  rateLimitsByLimitId: null,
});
check(
  "rate-limits-none",
  claudeHelpersOps.claudeRateLimitsNative({ available: true, primary: null, secondary: null }),
  "",
);
check(
  "rate-limits-unavailable",
  claudeHelpersOps.claudeRateLimitsNative({ available: false, primary, secondary: null }),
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
  throw new Error(`${report.failed} claude helpers 3 case(s) differ. See ${join(outDir, "report.json")}`);
}
