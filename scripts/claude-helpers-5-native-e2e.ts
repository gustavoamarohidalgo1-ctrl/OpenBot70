import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-5-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const lineCases: { name: string; taskType: string; description: string | null; taskId: string; expected: string }[] = [
  {
    name: "agent",
    taskType: "local_agent",
    description: "research",
    taskId: "t1",
    expected: "- Subagent \"research\": resume it with SendMessage to 't1'.",
  },
  {
    name: "bash",
    taskType: "local_bash",
    description: "build",
    taskId: "t2",
    expected: '- Background command "build" (task t2).',
  },
  { name: "other", taskType: "other", description: null, taskId: "t3", expected: '- Background task "t3" (task t3).' },
];
const results: CaseResult[] = [];
for (const entry of lineCases) {
  const native = claudeHelpersOps.lostBackgroundTaskLineNative({
    taskType: entry.taskType,
    description: entry.description,
    taskId: entry.taskId,
  });
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
const reportCases: {
  name: string;
  fields: Parameters<typeof claudeHelpersOps.endedBackgroundTaskReportNative>[0];
  expected: string;
}[] = [
  {
    name: "has-subagent",
    fields: { hasSubagent: true, status: "ended", summary: "", outputFile: null },
    expected: "",
  },
  {
    name: "with-summary",
    fields: { hasSubagent: false, status: "ended", summary: "done work", outputFile: null },
    expected: "Background task ended: done work",
  },
  {
    name: "with-output",
    fields: { hasSubagent: false, status: "failed", summary: "", outputFile: "/tmp/out.txt" },
    expected: "Background task failed. Its output is saved in /tmp/out.txt.",
  },
];
for (const entry of reportCases) {
  const native = claudeHelpersOps.endedBackgroundTaskReportNative(entry.fields);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} claude helpers 5 case(s) differ. See ${join(outDir, "report.json")}`);
}
