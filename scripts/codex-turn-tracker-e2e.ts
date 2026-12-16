import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { CodexTurnTracker } from "../src/backend/app-server-client-native";

const cases: string[] = [];
const minute = 60_000;
const tracker = new CodexTurnTracker();
const key = (thread: string) => JSON.stringify([thread, "turn"]);
const parts = (text: string) => [{ type: "text", text }];
function steer(id: number, text: string) {
  const settle = tracker.steer(id, {
    threadId: "root",
    expectedTurnId: "turn",
    clientUserMessageId: `send-${id}`,
    input: parts(text),
  });
  assert.ok(settle);
  return settle;
}
const event = (thread: string, method: string, params: DynamicRecord, now = 0, interrupted = false) =>
  tracker.observe(method, thread, params, key(thread), interrupted, now);
const start = (thread: string, at = 0) => event(thread, "turn/started", { turn: { id: "turn" } }, at);
const end = (thread: string, interrupted = false) =>
  event(thread, "turn/completed", { turn: { id: "turn" } }, 0, interrupted);
const stalls = (now: number, interrupted = new Set<string>(), before = now - minute) =>
  tracker.stalls(before, now, interrupted);
const spawn = (thread: string, ...children: string[]) =>
  event(thread, "item/completed", {
    item: { type: "collabAgentToolCall", tool: "spawnAgent", receiverThreadIds: children },
  });

try {
  start("root");
  const first = steer(1, "first");
  const second = steer(2, "second\nline");
  const third = steer(3, "third");
  first(true);
  second(true);
  third(true);
  const original = { type: "userMessage", id: "original", content: parts("prompt") };
  event("root", "item/started", { item: original });
  event("root", "item/completed", { item: original });
  const item = { type: "userMessage", id: "taken", content: [...parts("second"), { type: "image" }, ...parts("line")] };
  event("root", "item/started", { item });
  event("root", "item/completed", { item });
  assert.deepEqual(end("root").unread, ["send-1", "send-3"]);
  cases.push("exact multiline matching, duplicate user events and ordered unread deliveries");

  start("root");
  steer(4, "oldest")(true);
  steer(5, "next")(true);
  event("root", "item/completed", { item: original });
  event("root", "item/started", { item: { ...original, id: "edited" } });
  assert.deepEqual(end("root").unread, ["send-5"]);
  cases.push("an edited steer consumes the oldest message after the original user input");

  start("root");
  const late = steer(6, "late");
  const rejected = steer(7, "rejected");
  steer(8, "cancelled")(false);
  assert.deepEqual(end("root").unread, []);
  assert.equal(rejected(false), undefined);
  assert.deepEqual(late(true), { threadId: "root", turnId: "turn", unreadSteers: ["send-6"] });
  assert.equal(late(true), undefined);
  start("root");
  const interrupted = steer(9, "interrupted");
  steer(10, "accepted")(true);
  assert.deepEqual(end("root", true).unread, []);
  assert.equal(interrupted(true), undefined);
  cases.push("late acknowledgment sends once, rejected and interrupted steers stay silent");

  start("root");
  event("root", "error", { willRetry: true }, 4 * minute);
  event("root", "error", { willRetry: true }, 12 * minute);
  event("root", "item/started", { item: original }, 20 * minute);
  assert.deepEqual(stalls(29 * minute - 1), []);
  assert.deepEqual(stalls(29 * minute, new Set([key("root")])), []);
  assert.deepEqual(stalls(29 * minute), [{ threadId: "root", turnId: "turn", openItems: 0, silentForMinutes: 25 }]);
  event("root", "item/agentMessage/delta", {}, 30 * minute);
  assert.equal(stalls(45 * minute).length, 1);
  end("root");
  cases.push("retry clock starts once and ordinary output restores the normal deadline");

  start("root");
  const tool = { id: "command", type: "commandExecution" };
  event("root", "item/started", { item: tool }, minute);
  assert.deepEqual(stalls(61 * minute - 1), []);
  assert.equal(stalls(61 * minute)[0]?.openItems, 1);
  event("root", "item/completed", { item: tool }, 62 * minute);
  assert.equal(stalls(77 * minute)[0]?.openItems, 0);
  assert.deepEqual(stalls(95 * minute, new Set(), 63 * minute), []);
  assert.equal(stalls(108 * minute)[0]?.silentForMinutes, 15);
  end("root");
  cases.push("open tools extend the deadline and computer sleep does not count as inactivity");

  tracker.clear();
  start("root");
  spawn("root", "a", "b", "a");
  spawn("a", "nested");
  spawn("nested", "root");
  start("a");
  start("nested");
  event("nested", "item/agentMessage/delta", {}, 10 * minute);
  assert.deepEqual(stalls(20 * minute), []);
  tracker.request("host", "nested", key("nested"));
  assert.deepEqual(stalls(90 * minute), []);
  tracker.respond("host", 91 * minute);
  assert.deepEqual(
    stalls(106 * minute).map(({ threadId }) => threadId),
    ["root"],
  );
  assert.deepEqual(tracker.stop("root"), ["a", "nested", "b"]);
  assert.equal(start("nested").stopTurn, true);
  assert.deepEqual(spawn("root", "late").stop, ["late"]);
  assert.equal(start("late").stopTurn, true);
  cases.push("nested activity, host requests, cycle prevention and ordered cancellation of descendants");

  tracker.clear();
  start("root");
  event("root", "item/started", { item: { type: "subAgentActivity", agentThreadId: "sub" } });
  start("sub");
  tracker.request("closed", "sub", key("sub"));
  assert.equal(end("sub").running, true);
  assert.deepEqual(
    stalls(15 * minute).map(({ threadId }) => threadId),
    ["root"],
  );
  assert.equal(end("root").running, false);
  assert.deepEqual(stalls(90 * minute), []);
  cases.push("completion releases pending child requests and stops the last clock");

  start("root");
  const pending = steer(11, "old process");
  end("root");
  tracker.clear();
  start("root");
  assert.equal(pending(true), undefined);
  assert.deepEqual(tracker.stop("root"), []);
  assert.deepEqual(end("root").unread, []);
  cases.push("restarting the client clears old turn state");
} finally {
  tracker.clear();
}

const out = join(import.meta.dirname, "..", ".openbot-build", "codex-turn-tracker-e2e");
mkdirSync(out, { recursive: true });
const report = { ok: true, passed: cases.length, cases };
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify(report)}\n`);
