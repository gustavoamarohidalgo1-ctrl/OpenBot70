import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudePlanKeepNative } from "../src/backend/agent/claude-plan-keep-native";
import {
  foldClaudePlanCall,
  newClaudePlanState,
  startClaudePlanTurn,
  UNTRACKED_CLAUDE_PLAN,
} from "../src/backend/agent/plan-updates";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-plan-keep-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly entries: readonly (readonly [string, string])[];
}

const cases: Case[] = [
  {
    name: "mixed",
    entries: [
      ["a", "completed"],
      ["b", "in_progress"],
      ["c", "pending"],
    ],
  },
  {
    name: "all-completed",
    entries: [
      ["a", "completed"],
      ["b", "completed"],
    ],
  },
  {
    name: "none-completed",
    entries: [
      ["a", "pending"],
      ["b", "in_progress"],
    ],
  },
  { name: "empty", entries: [] },
];

function mirror(entries: readonly (readonly [string, string])[]): string[] {
  return entries.filter((entry) => entry[1] !== "completed").map((entry) => entry[0]);
}
const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = mirror(entry.entries);
  const native = claudePlanKeepNative(entry.entries);
  results.push({
    name: entry.name,
    pass: JSON.stringify(native) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
  });
}

function wiredState(): { hasA: boolean; hasB: boolean } {
  const state = newClaudePlanState();
  foldClaudePlanCall(state, {
    id: "todo",
    name: "TodoWrite",
    input: {
      todos: [
        { content: "A", status: "completed" },
        { content: "B", status: "inProgress" },
      ],
    },
  });
  startClaudePlanTurn(state);
  const steps = state.steps();
  const untracked = foldClaudePlanCall(state, { id: "u1", name: "TaskUpdate", input: { taskId: "todo-0" } });
  return { hasA: untracked !== UNTRACKED_CLAUDE_PLAN, hasB: steps.some((step) => step.step === "B") };
}

process.env.OPENBOT_CLAUDE_PLAN_KEEP_DISABLED = "1";
const expectedWired = wiredState();
delete process.env.OPENBOT_CLAUDE_PLAN_KEEP_DISABLED;
const wiredResult = wiredState();
process.env.OPENBOT_CLAUDE_PLAN_KEEP_DISABLED = "1";
const fallbackResult = wiredState();
delete process.env.OPENBOT_CLAUDE_PLAN_KEEP_DISABLED;
results.push({
  name: "wired-state",
  pass:
    JSON.stringify(wiredResult) === JSON.stringify(expectedWired) &&
    JSON.stringify(fallbackResult) === JSON.stringify(expectedWired) &&
    expectedWired.hasA === false &&
    expectedWired.hasB === true,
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
  throw new Error(`${report.failed} claude plan keep case(s) differ. See ${join(outDir, "report.json")}`);
}
