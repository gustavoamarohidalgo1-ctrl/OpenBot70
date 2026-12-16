import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  acpPlanSteps,
  acpToolPlanSteps,
  foldClaudePlanCall,
  foldClaudePlanResult,
  newClaudePlanState,
  type PlanUpdateStep,
  planFromNotification,
  startClaudePlanTurn,
  UNTRACKED_CLAUDE_PLAN,
} from "../src/backend/agent/plan-updates";

const out = join(import.meta.dirname, "..", ".openbot-build", "backend-bridge-plan-updates-e2e");
mkdirSync(out, { recursive: true });

const cases: string[] = [];

const notification = planFromNotification({
  explanation: "Why",
  plan: [
    { step: "One", status: "completed", activeText: "Doing one" },
    { step: "Two", status: "in_progress" },
    { step: "Café", status: "weird" },
  ],
});
assert.deepEqual(notification, {
  explanation: "Why",
  steps: [
    { id: "0", text: "One", status: "completed", activeText: "Doing one" },
    { id: "1", text: "Two", status: "inProgress" },
    { id: "2", text: "Café", status: "pending" },
  ],
});
assert.equal(planFromNotification(null), null);
cases.push("notification");

const acp = acpPlanSteps([
  { content: "First", status: "completed" },
  { content: "Second", status: "in_progress" },
  { content: "Third" },
]);
assert.deepEqual(acp, [
  { step: "First", status: "completed" },
  { step: "Second", status: "inProgress" },
  { step: "Third", status: "pending" },
]);
assert.deepEqual(
  acpToolPlanSteps({
    metadata: {
      todos: [
        { content: "First", status: "completed" },
        { content: "Gone", status: "cancelled" },
        { content: "Third", status: "in_progress" },
      ],
    },
  }),
  [
    { step: "First", status: "completed" },
    { step: "Third", status: "inProgress" },
  ],
);
assert.equal(acpToolPlanSteps({}), null);
cases.push("acp");

function stepsOf(value: ReturnType<typeof foldClaudePlanCall>): PlanUpdateStep[] {
  if (!Array.isArray(value)) throw new Error("Expected plan steps.");
  return value;
}

const state = newClaudePlanState();
const afterTodo = foldClaudePlanCall(state, {
  id: "todo",
  name: "TodoWrite",
  input: {
    todos: [
      { content: "A", status: "completed" },
      { content: "B", status: "inProgress", activeForm: "Doing B" },
    ],
  },
});
assert.deepEqual(afterTodo, [
  { step: "A", status: "completed" },
  { step: "B", status: "inProgress", activeText: "Doing B" },
]);
startClaudePlanTurn(state);
assert.deepEqual(state.steps(), [{ step: "B", status: "inProgress", activeText: "Doing B" }]);
assert.equal(
  foldClaudePlanCall(state, { id: "u1", name: "TaskUpdate", input: { taskId: "todo-0" } }),
  UNTRACKED_CLAUDE_PLAN,
);
cases.push("todo-and-start");

assert.deepEqual(foldClaudePlanCall(state, { id: "c1", name: "TaskCreate", input: { subject: "Created" } }), [
  { step: "B", status: "inProgress", activeText: "Doing B" },
  { step: "Created", status: "pending" },
]);
assert.equal(
  stepsOf(foldClaudePlanCall(state, { id: "u2", name: "TaskUpdate", input: { taskId: "c1", status: "completed" } }))[1]
    ?.status,
  "completed",
);
assert.deepEqual(
  foldClaudePlanCall(state, { id: "u3", name: "TaskUpdate", input: { taskId: "c1", status: "deleted" } }),
  [{ step: "B", status: "inProgress", activeText: "Doing B" }],
);
cases.push("task-update");

foldClaudePlanCall(state, { id: "create-1", name: "TaskCreate", input: { subject: "Merge me" } });
foldClaudePlanResult(state, "create-1", { task: { id: "42" } }, "done");
assert.equal(
  stepsOf(
    foldClaudePlanCall(state, { id: "u4", name: "TaskUpdate", input: { taskId: "42", status: "completed" } }),
  ).find((step) => step.step === "Merge me")?.status,
  "completed",
);
cases.push("task-result-rename");

foldClaudePlanCall(state, { id: "create-2", name: "TaskCreate", input: { subject: "Drop me" } });
foldClaudePlanResult(state, "create-2", null, "no task id");
assert.deepEqual(
  state.steps().some((step) => step.step === "Drop me"),
  true,
);
cases.push("task-result-noop");

writeFileSync(join(out, "report.json"), `${JSON.stringify({ ok: true, cases }, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ ok: true, cases })}\n`);
