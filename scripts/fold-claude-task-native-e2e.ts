import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as subagentUpdatesOps } from "../src/backend/agent/subagent-updates-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "fold-claude-task-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];
const serialized = {
  turns: [
    [
      "turn-1",
      {
        subagents: [{ id: "sub-1", status: "running", steps: [] }],
        ended: false,
      },
    ],
  ],
  turnOf: [["sub-1", "turn-1"]],
  aliases: [],
  streams: [],
};
const native = subagentUpdatesOps.foldClaudeTaskNative({
  serialized,
  message: {
    type: "system",
    subtype: "task_notification",
    summary: "done report",
    status: "completed",
    tool_use_id: "sub-1",
  },
  now: "2026-01-01T00:00:00.000Z",
  stepLimit: 20,
});
results.push({
  name: "fold-task-completed",
  pass:
    native !== undefined &&
    native.change !== "null" &&
    native.state.includes("done report") &&
    native.state.includes("completed"),
  nativeUsed: native !== undefined,
});
const backgrounded = subagentUpdatesOps.foldClaudeTaskNative({
  serialized,
  message: { type: "system", subtype: "task_started", task_id: "task-9", tool_use_id: "sub-1", is_backgrounded: true },
  now: "2026-01-01T00:00:00.000Z",
  stepLimit: 20,
});
results.push({
  name: "fold-task-background",
  pass: backgrounded !== undefined && backgrounded.state.includes('"background":true'),
  nativeUsed: backgrounded !== undefined,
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
  throw new Error(`${report.failed} fold claude task case(s) differ. See ${join(outDir, "report.json")}`);
}
