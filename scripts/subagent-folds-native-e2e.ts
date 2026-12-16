import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  foldClaudeSubagentCall,
  newSubagentState,
  serializeSubagentState,
} from "../src/backend/agent/subagent-updates";
import { foldClaudeSubagentCallNative } from "../src/backend/agent/subagent-updates-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "subagent-folds-native-e2e");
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
process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED = "1";
const expectedState = newSubagentState();
const expected = foldClaudeSubagentCall(
  expectedState,
  "turn-1",
  { id: "c1", name: "Task", input: { description: "Research", subagent_type: "explore" } },
  "2026-01-01T00:00:00Z",
);
delete process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED;
const wiredState = newSubagentState();
const wired = foldClaudeSubagentCall(
  wiredState,
  "turn-1",
  { id: "c1", name: "Task", input: { description: "Research", subagent_type: "explore" } },
  "2026-01-01T00:00:00Z",
);
process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED = "1";
const fallbackState = newSubagentState();
const fallback = foldClaudeSubagentCall(
  fallbackState,
  "turn-1",
  { id: "c1", name: "Task", input: { description: "Research", subagent_type: "explore" } },
  "2026-01-01T00:00:00Z",
);
delete process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED;
results.push({
  name: "fold-claude-call",
  pass:
    JSON.stringify(wired) === JSON.stringify(expected) &&
    JSON.stringify(fallback) === JSON.stringify(expected) &&
    JSON.stringify(serializeSubagentState(wiredState)) === JSON.stringify(serializeSubagentState(expectedState)),
  nativeUsed: wired !== null,
});
const nativeDirect = foldClaudeSubagentCallNative(
  serializeSubagentState(newSubagentState()),
  "turn-1",
  { id: "c1", name: "Task", input: { description: "Research", subagent_type: "explore" } },
  "2026-01-01T00:00:00Z",
);
const changeRaw = nativeDirect ? parseNative(nativeDirect.change) : undefined;
const changeRecord = isDynamicRecord(changeRaw) ? changeRaw : undefined;
results.push({
  name: "fold-claude-call-native",
  pass: nativeDirect !== undefined && changeRecord?.turnId === "turn-1",
  nativeUsed: nativeDirect !== undefined,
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
  throw new Error(`${report.failed} subagent folds case(s) differ. See ${join(outDir, "report.json")}`);
}
