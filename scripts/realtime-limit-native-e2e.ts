import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasZeroRealtimeLimit } from "../src/backend/agent/realtime-limit";
import { hasZeroRealtimeLimitNative } from "../src/backend/agent/realtime-limit-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "realtime-limit-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases = [{ name: "current-host" }];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_REALTIME_LIMIT_DISABLED = "1";
  const expected = hasZeroRealtimeLimit();
  delete process.env.OPENBOT_REALTIME_LIMIT_DISABLED;
  const native = hasZeroRealtimeLimitNative();
  const wired = hasZeroRealtimeLimit();
  process.env.OPENBOT_REALTIME_LIMIT_DISABLED = "1";
  const fallback = hasZeroRealtimeLimit();
  delete process.env.OPENBOT_REALTIME_LIMIT_DISABLED;
  const nativeExpected = process.platform === "linux";
  const pass =
    wired === expected && fallback === expected && (nativeExpected ? native === expected : native === undefined);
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
  throw new Error(`${report.failed} realtime limit case(s) differ. See ${join(outDir, "report.json")}`);
}
