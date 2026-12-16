import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canConfineProcessesNative } from "../src/backend/can-confine-processes-native";
import { canConfineProcesses } from "../src/backend/process-confinement";

const outDir = join(import.meta.dir, "..", ".openbot-build", "can-confine-processes-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly platform: NodeJS.Platform;
  readonly expected: boolean;
}

const cases: Case[] = [
  { name: "darwin", platform: "darwin", expected: true },
  { name: "linux", platform: "linux", expected: false },
  { name: "win32", platform: "win32", expected: false },
  { name: "freebsd", platform: "freebsd", expected: false },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_CAN_CONFINE_PROCESSES_DISABLED = "1";
  const expected = canConfineProcesses(entry.platform);
  delete process.env.OPENBOT_CAN_CONFINE_PROCESSES_DISABLED;
  const native = canConfineProcessesNative(entry.platform);
  const wired = canConfineProcesses(entry.platform);
  process.env.OPENBOT_CAN_CONFINE_PROCESSES_DISABLED = "1";
  const fallback = canConfineProcesses(entry.platform);
  delete process.env.OPENBOT_CAN_CONFINE_PROCESSES_DISABLED;
  const pass = wired === expected && fallback === expected && native === entry.expected && expected === entry.expected;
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
  throw new Error(`${report.failed} can confine processes case(s) differ. See ${join(outDir, "report.json")}`);
}
