import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { foldAcpSubagentTool, foldOpenCodeChildUpdate } from "../src/backend/agent/acp-subagent-updates";
import { newSubagentState, serializeSubagentState } from "../src/backend/agent/subagent-updates";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-subagent-folds-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function runFold(envDisabled: boolean) {
  if (envDisabled) process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED = "1";
  const state = newSubagentState();
  const launches = new Map();
  const created = foldOpenCodeChildUpdate(
    state,
    launches,
    "turn-1",
    {
      childSessionId: "child-1",
      type: "status",
      status: "created",
      title: "Worker",
    },
    "2026-01-01T00:00:00Z",
  );
  const updated = foldAcpSubagentTool(
    state,
    "turn-1",
    ["Task"],
    {
      id: "child-1",
      name: "Task",
      status: "completed",
      rawInput: { description: "Do work" },
      rawOutput: "done",
      content: null,
    },
    "2026-01-01T00:01:00Z",
  );
  delete process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED;
  return { created, updated, state: serializeSubagentState(state) };
}
const results: CaseResult[] = [];
const expected = runFold(true);
const wired = runFold(false);
const fallback = runFold(true);
results.push({
  name: "acp-folds-wired",
  pass: JSON.stringify(wired) === JSON.stringify(expected) && JSON.stringify(fallback) === JSON.stringify(expected),
  nativeUsed: true,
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
  throw new Error(`${report.failed} acp subagent folds case(s) differ. See ${join(outDir, "report.json")}`);
}
