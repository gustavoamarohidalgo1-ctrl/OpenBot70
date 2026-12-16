import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { grokStateRateLimitsNative } from "../src/backend/acp-configuration-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "grok-rate-limits-native-e2e");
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
const native = parseNative(
  grokStateRateLimitsNative({
    config: {
      monthlyLimit: { val: 10000 },
      used: { val: 2500 },
      currentPeriod: {
        start: "2026-01-01T00:00:00.000Z",
        end: "2026-01-08T00:00:00.000Z",
        type: "weekly",
      },
    },
  }),
);
const rateLimits = isDynamicRecord(native) && isDynamicRecord(native.rateLimits) ? native.rateLimits : undefined;
const secondary = isDynamicRecord(rateLimits?.secondary) ? rateLimits.secondary : undefined;
results.push({
  name: "grok-rate-limits",
  pass:
    secondary?.usedPercent === 25 &&
    secondary?.windowDurationMins === 10080 &&
    secondary?.resetsAt === Date.parse("2026-01-08T00:00:00.000Z") / 1000,
  nativeUsed: native !== undefined,
});
const empty = parseNative(grokStateRateLimitsNative({}));
results.push({
  name: "grok-rate-limits-empty",
  pass: isDynamicRecord(empty) && empty.rateLimits === null && empty.rateLimitsByLimitId === null,
  nativeUsed: empty !== undefined,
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
  throw new Error(`${report.failed} grok rate limits case(s) differ. See ${join(outDir, "report.json")}`);
}
