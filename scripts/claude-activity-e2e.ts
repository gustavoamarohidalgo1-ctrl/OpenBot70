import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { quietBackground, STALLED_HOST_CALL, updateBackground, watchStall } from "../src/backend/claude-helpers-native";

const cases: string[] = [];
const minute = 60_000;
const thread: Parameters<typeof updateBackground>[0] = {
  backgroundRoster: [],
  backgroundTasks: 0,
  unreportedTasks: [],
};
const task = (id: string) => ({ task_id: id, task_type: "agent", description: ` running   ${id}\n ` });
const ambient = { ...task("ambient"), ambient: true };
assert.deepEqual(updateBackground(thread, [ambient], false), { notify: false, transition: "none" });
assert.deepEqual(updateBackground(thread, [task("a"), ambient, task("b")], false), {
  notify: true,
  transition: "hold",
});
assert.deepEqual(thread.backgroundRoster, [
  { id: "a", type: "agent", description: "running a" },
  { id: "b", type: "agent", description: "running b" },
]);
assert.deepEqual(updateBackground(thread, [task("b"), task("c"), task("d")], false), {
  notify: true,
  transition: "none",
});
assert.deepEqual(updateBackground(thread, [task("b")], false), { notify: false, transition: "none" });
assert.deepEqual(
  thread.unreportedTasks.map((entry) => entry.id),
  ["a", "c", "d"],
);
assert.deepEqual(updateBackground(thread, [ambient], false), { notify: true, transition: "await" });
assert.deepEqual(
  thread.unreportedTasks.map((entry) => entry.id),
  ["a", "c", "d", "b"],
);
cases.push("idle background work holds a thread and keeps ended tasks in roster order");

updateBackground(thread, [task("live"), null], true);
assert.equal(thread.backgroundTasks, 2);
assert.equal(thread.backgroundRoster.length, 1);
updateBackground(thread, undefined, true);
assert.equal(thread.backgroundTasks, 0);
assert.equal(thread.unreportedTasks.length, 4);
cases.push("active turns omit ended tasks and count nonambient entries without an ID");

const deadline = 30 * minute;
assert.equal(quietBackground(true, 1, 1, deadline, deadline), false);
assert.equal(quietBackground(true, 1, 1, deadline + 1, deadline), true);
assert.equal(quietBackground(false, 1, 1, deadline + 1, deadline), false);
assert.equal(quietBackground(true, 0, 1, deadline + 1, deadline), false);
assert.equal(quietBackground(true, 1, 1, deadline + 1, Number.POSITIVE_INFINITY), false);
assert.equal(quietBackground(true, 1, 1, 1, 0), true);
cases.push("quiet expiry includes the exact deadline and only persistent running tasks");

function watch() {
  const turn: Parameters<typeof watchStall>[0] = {
    lastActivityAt: 0,
    hostCallsStoppedAt: null,
    hostToolCalls: new Set(),
    toolCalls: new Map(),
    stopRequested: false,
    stalled: false,
  };
  const events: string[] = [];
  const tick = (now: number, state: Partial<Parameters<typeof watchStall>[1]> = {}) =>
    watchStall(
      turn,
      { now, before: now - minute, waiting: false, current: true, compacting: false, ...state },
      (action, silent) => events.push(`${action}:${silent}`),
    );
  const connect = (name: string) => {
    const controller = new AbortController();
    controller.signal.addEventListener("abort", () => events.push(name));
    turn.hostToolCalls.add(controller);
    return controller.signal;
  };
  return { turn, events, tick, connect };
}

const idle = watch();
assert.equal(idle.tick(15 * minute - 1), false);
assert.equal(idle.tick(15 * minute), true);
assert.equal(idle.turn.stalled, true);
assert.deepEqual(idle.events, ["close:15"]);
const compact = watch();
assert.equal(compact.tick(15 * minute, { compacting: true }), false);
assert.equal(compact.tick(60 * minute, { compacting: true }), true);
cases.push("normal and compacting turns use different stall deadlines");

const hosts = watch();
hosts.turn.toolCalls.set("tool", { name: "Read", input: {} });
const first = hosts.connect("a");
const second = hosts.connect("b");
assert.equal(hosts.tick(60 * minute - 1), false);
assert.equal(first.aborted, false);
assert.equal(hosts.tick(60 * minute), false);
assert.equal(first.reason, STALLED_HOST_CALL);
assert.equal(second.reason, STALLED_HOST_CALL);
assert.equal(hosts.turn.hostToolCalls.size, 0);
assert.equal(hosts.turn.stalled, false);
assert.equal(hosts.turn.hostCallsStoppedAt, 60 * minute);
const late = hosts.connect("late");
hosts.turn.lastActivityAt = 61 * minute;
assert.equal(hosts.tick(62 * minute - 1), false);
assert.equal(late.aborted, false);
assert.equal(hosts.tick(62 * minute), true);
assert.equal(late.aborted, true);
assert.notEqual(late.reason, STALLED_HOST_CALL);
assert.deepEqual(hosts.events, ["abort:60", "a", "b", "close:1", "late"]);
cases.push("host cancellation order and two-minute grace before closing a stalled query");

const sleeping = watch();
assert.equal(sleeping.tick(35 * minute, { before: 10 * minute }), false);
assert.equal(sleeping.turn.lastActivityAt, 24 * minute);
assert.equal(sleeping.tick(39 * minute, { waiting: true }), false);
assert.equal(sleeping.turn.lastActivityAt, 39 * minute);
assert.equal(sleeping.tick(54 * minute - 1), false);
assert.equal(sleeping.tick(54 * minute), true);
cases.push("sleep adjustment and waiting for the user reset activity");

const stopped = watch();
const signal = stopped.connect("pending");
stopped.turn.stopRequested = true;
assert.equal(stopped.tick(90 * minute), false);
stopped.turn.stopRequested = false;
assert.equal(stopped.tick(91 * minute, { current: false }), false);
assert.equal(signal.aborted, false);
assert.deepEqual(stopped.events, []);
cases.push("manual stop and a replaced runtime prevent duplicate cancellation");

const out = join(import.meta.dirname, "..", ".openbot-build", "claude-activity-e2e");
mkdirSync(out, { recursive: true });
const report = { ok: true, passed: cases.length, cases };
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify(report)}\n`);
