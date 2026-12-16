import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { ClaudeReplyStream } from "../src/backend/claude-helpers-native";

const cases: string[] = [];
function stream() {
  const events: { method: string; id: unknown; phase: unknown; text: unknown }[] = [];
  const reply = new ClaudeReplyStream("turn", (method, params) => {
    const item = isDynamicRecord(params.item) ? params.item : null;
    events.push({ method, id: item?.id ?? params.itemId, phase: item?.phase, text: item?.text ?? params.delta });
  });
  const snapshot = (uuid: string, text: string, blocks: string[] = [], before = "") =>
    reply.update({ kind: "snapshot", uuid, messageId: "message", blocks, before, text });
  const text = (value: string) => reply.update({ kind: "text", text: value });
  const think = (n: number, value: string) =>
    reply.update({ kind: "thinking", key: `message:thinking:${n}`, text: value });
  const finish = () => {
    reply.update({ kind: "finish" });
    return events.filter(({ method }) => method === "item/completed");
  };
  return { reply, events, snapshot, text, think, finish };
}

const seen = stream();
seen.think(0, "Hel");
seen.think(0, "lo");
seen.snapshot("a", "", ["Hello"]);
seen.snapshot("a", "", ["duplicate"]);
seen.snapshot("b", "", ["", "More"]);
seen.think(2, "!");
seen.text("Answer");
seen.snapshot("c", "Answer");
const seenItems = seen.finish();
assert.deepEqual(
  seen.events.map(({ method }) => method),
  [
    "item/started",
    "item/agentMessage/delta",
    "item/agentMessage/delta",
    "item/agentMessage/delta",
    "item/agentMessage/delta",
    "item/completed",
    "item/completed",
  ],
);
assert.deepEqual(
  seenItems.map(({ text }) => text),
  ["Hello\nMore!", "Answer"],
);
assert.equal(seenItems[0]?.id, "turn:reasoning");
assert.equal(seenItems[0]?.phase, "commentary");
assert.equal(seenItems[1]?.id, "turn:assistant");
cases.push("streamed thoughts, repeated snapshots and empty block ordinals");

const corrected = stream();
corrected.text("first");
corrected.reply.update({ kind: "flush" });
corrected.text("tail");
corrected.snapshot("msg", "new 🌏tail");
assert.deepEqual(
  corrected.finish().map(({ id, text }) => [id, text]),
  [
    ["turn:narration:0", "first"],
    ["turn:narration:0", "new 🌏"],
    ["turn:assistant", "tail"],
  ],
);
cases.push("correction reuses a published ID and preserves the held answer");

const boundary = stream();
boundary.text("note");
boundary.reply.update({ kind: "boundary" });
boundary.text("final");
assert.deepEqual(
  boundary.finish().map(({ id, text }) => [id, text]),
  [
    ["turn:narration:0:aside", "note"],
    ["turn:assistant", "final"],
  ],
);
cases.push("empty or redacted thinking separates an aside from the answer");

const cut = stream();
cut.text("part");
cut.reply.update({ kind: "stop", reason: "max_tokens" });
cut.reply.update({ kind: "boundary" });
cut.think(0, "continue");
cut.text(" two");
assert.deepEqual(
  cut.finish().map(({ text }) => text),
  ["continue", "part two"],
);
cases.push("max_tokens continuation across a thinking boundary");

const blocked = stream();
blocked.snapshot("blocked", "original");
blocked.text(" transient");
blocked.reply.update({ kind: "blocked" });
blocked.reply.update({ kind: "message" });
blocked.snapshot("next", "new");
assert.deepEqual(
  blocked.finish().map(({ text }) => text),
  ["original", "new"],
);
cases.push("stop hook feedback closes the previous answer from the stored snapshot");

const split = stream();
split.snapshot("a", "lead\nanswer", ["thought"], "lead\n");
split.reply.update({ kind: "result", text: "ignored fallback", structured: false });
assert.deepEqual(
  split.finish().map(({ text }) => text),
  ["lead\n", "thought", "answer"],
);
cases.push("mixed snapshot and ignored fallback");

const left = stream();
const right = stream();
left.text("first");
right.reply.update({ kind: "result", text: "fallback", structured: false });
left.reply.update({ kind: "result", text: '{"value":1}', structured: true });
assert.equal(left.reply.hasText, true);
assert.equal(right.finish()[0]?.text, "fallback");
assert.equal(left.finish()[0]?.text, 'first{"value":1}');
cases.push("parallel streams with the same turn ID keep separate results");

const unicode = stream();
const smile = "😀";
unicode.text(smile.slice(0, 1));
unicode.think(0, smile.slice(1));
unicode.think(0, smile.slice(0, 1));
unicode.text(smile.slice(1));
assert.deepEqual(
  unicode.finish().map(({ text }) => text),
  [smile.slice(0, 1), smile.slice(1) + smile.slice(0, 1), smile.slice(1)],
);
cases.push("isolated UTF-16 units survive narration and thought boundaries");

const large = stream();
const body = "á".repeat(100_000);
large.text(smile.slice(0, 1));
large.text(smile.slice(1) + body);
large.reply.update({ kind: "flush" });
large.text("after");
const completed = large.finish();
assert.equal(completed[0]?.text, smile + body);
assert.equal(completed[1]?.text, "after");
cases.push("split emoji and large narration cross the native adapter");

const out = join(import.meta.dirname, "..", ".openbot-build", "claude-stream-state-e2e");
mkdirSync(out, { recursive: true });
const report = { ok: true, passed: cases.length, cases };
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify(report)}\n`);
