import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { editPlanNative, laneOrderNative, steerPlanNative } from "../src/backend/agent/queue-controls-native";

const passed: string[] = [];
function check(label: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, label);
  passed.push(label);
}

for (const action of ["begin", "retain-attachments", "save", "cancel"] as const) {
  check(`A pending edit permits ${action}`, editPlanNative(action, undefined), {
    outcome: "apply",
    discardDrafts: false,
  });
}

for (const finished of ["cancel", "save"] as const) {
  for (const action of ["begin", "retain-attachments"] as const) {
    check(`${action} is rejected after ${finished}`, editPlanNative(action, finished), {
      outcome: "finished",
      discardDrafts: false,
    });
  }
}
check("A repeated save discards drafts and checks the saved payload", editPlanNative("save", "save"), {
  outcome: "verifySave",
  discardDrafts: true,
});
check("A save after cancellation discards drafts before the error", editPlanNative("save", "cancel"), {
  outcome: "cancelled",
  discardDrafts: true,
});
check("Cancel cannot undo a save", editPlanNative("cancel", "save"), { outcome: "saved", discardDrafts: false });
check("Repeat cancellation reads the current queue", editPlanNative("cancel", "cancel"), {
  outcome: "replay",
  discardDrafts: false,
});

const queue = ["routine", "a", "task", "held", "b", "tail"];
const lane = ["a", "held", "b"];
check("Only positions in the specified lane change", laneOrderNative(queue, lane, ["b", "a"], ["held"]), [
  "routine",
  "b",
  "task",
  "held",
  "a",
  "tail",
]);
check("An omitted row must still be held for editing", laneOrderNative(queue, lane, ["b", "a"], []), null);
check("A different task cannot supply a row", laneOrderNative(queue, lane, ["b", "a", "task"], ["held"]), null);
check("An empty order leaves all held rows in place", laneOrderNative(queue, lane, [], lane), queue);
check("The caller's queue retains its original order", queue, ["routine", "a", "task", "held", "b", "tail"]);
check("Unicode IDs use exact matching", laneOrderNative(["猫", "🐈", "é", "é"], ["猫", "é"], ["é", "猫"], []), [
  "é",
  "🐈",
  "é",
  "猫",
]);
const otherLanes = Array.from(
  { length: 2_000 },
  (_, index) => `other-lane-delivery-${index.toString().padStart(20, "0")}`,
);
const large = laneOrderNative(["a", ...otherLanes, "b"], ["a", "b"], ["b", "a"], []);
check("A large queue only needs two replacement positions", large, ["b", ...otherLanes, "a"]);

const user = {
  provider: "codex",
  senderKind: "user",
  slash: false,
  busyModeSteer: false,
  routineTurn: false,
  supported: true,
} as const;
const ordinary = { fallback: null, note: "user", framedAsUser: false, wait: "never" };
check("A user steer includes the user note", steerPlanNative(user), ordinary);
check("A slash command has no note", steerPlanNative({ ...user, slash: true }), { ...ordinary, note: "none" });
check("An agent uses the teammate note", steerPlanNative({ ...user, senderKind: "agent", slash: true }), {
  ...ordinary,
  note: "teammate",
});
check(
  "The routine restriction has priority over unsupported models",
  steerPlanNative({
    ...user,
    routineTurn: true,
    supported: false,
  }),
  { fallback: "steer-failed" },
);
check("Unsupported models keep the message queued", steerPlanNative({ ...user, supported: false }), {
  fallback: "provider-unsupported",
});
const claude = { ...user, provider: "claude" } as const;
const claudeResult = { ...ordinary, note: "none", framedAsUser: true };
check("Claude frames a normal steer as a user message", steerPlanNative(claude), claudeResult);
check("A busy Claude user steer checks the open question", steerPlanNative({ ...claude, busyModeSteer: true }), {
  ...claudeResult,
  wait: "ifAskingUser",
});
for (const senderKind of ["agent", "routine"] as const) {
  check(
    `A busy Claude ${senderKind} steer waits for tools`,
    steerPlanNative({
      ...claude,
      senderKind,
      busyModeSteer: true,
    }),
    { ...claudeResult, wait: "always" },
  );
}
check(
  "Grok frames its own note without waiting for tools",
  steerPlanNative({
    ...user,
    provider: "grok",
    busyModeSteer: true,
  }),
  { ...ordinary, note: "none" },
);

const directory = resolve(import.meta.dirname, "..", ".openbot-build", "queue-control-planning-e2e");
mkdirSync(directory, { recursive: true });
writeFileSync(resolve(directory, "report.json"), `${JSON.stringify({ count: passed.length, passed }, null, 2)}\n`);
