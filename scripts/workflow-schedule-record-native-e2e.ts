import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { workflowScheduleRecordNative } from "../src/backend/workflows/workflow-schedule-record-native";
import { workflowScheduleRecord } from "../src/backend/workflows/workflow-triggers";

const outDir = join(import.meta.dir, "..", ".openbot-build", "workflow-schedule-record-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: { name: string; output: string }[] = [
  {
    name: "full",
    output: "Run time: 2026-12-10T09:00:00.000Z\nLocal time of this run: Thursday, 2026-12-10 04:00 in America/Lima",
  },
  { name: "run-time-only", output: "Run time: 2026-12-10T09:00:00.000Z" },
  { name: "none", output: "no schedule here" },
  { name: "empty", output: "" },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_WORKFLOW_SCHEDULE_RECORD_DISABLED = "1";
  const expected = workflowScheduleRecord(entry.output);
  delete process.env.OPENBOT_WORKFLOW_SCHEDULE_RECORD_DISABLED;
  const native = workflowScheduleRecordNative(entry.output);
  const wired = workflowScheduleRecord(entry.output);
  process.env.OPENBOT_WORKFLOW_SCHEDULE_RECORD_DISABLED = "1";
  const fallback = workflowScheduleRecord(entry.output);
  delete process.env.OPENBOT_WORKFLOW_SCHEDULE_RECORD_DISABLED;
  const pass =
    JSON.stringify(wired) === JSON.stringify(expected) &&
    JSON.stringify(fallback) === JSON.stringify(expected) &&
    JSON.stringify(native) === JSON.stringify(expected);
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
  throw new Error(`${report.failed} workflow schedule record case(s) differ. See ${join(outDir, "report.json")}`);
}
