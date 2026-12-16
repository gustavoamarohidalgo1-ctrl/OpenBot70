import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-6-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const VALID = "550e8400-e29b-41d4-a716-446655440000";
const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({ name, pass: native === expected, nativeUsed: native !== undefined });
}
check("ttl-5m", claudeHelpersOps.claudeCacheTtlNative(10, 0, 300000, 3600000), 300000);
check("ttl-1h", claudeHelpersOps.claudeCacheTtlNative(0, 10, 300000, 3600000), 3600000);
check("ttl-none", claudeHelpersOps.claudeCacheTtlNative(0, 0, 300000, 3600000), -1);
check("ttl-both-prefers-short", claudeHelpersOps.claudeCacheTtlNative(5, 5, 300000, 3600000), 300000);
check("uuid-chosen", claudeHelpersOps.promptUuidChoiceNative(true, VALID, true), VALID);
check("uuid-not-valid", claudeHelpersOps.promptUuidChoiceNative(true, VALID, false), "");
check("uuid-no-request", claudeHelpersOps.promptUuidChoiceNative(false, VALID, true), "");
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
  throw new Error(`${report.failed} claude helpers 6 case(s) differ. See ${join(outDir, "report.json")}`);
}
