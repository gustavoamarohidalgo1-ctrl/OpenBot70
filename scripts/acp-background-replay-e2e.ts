import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { AcpTurn } from "../src/backend/acp-client-types";
import {
  afterShownTail,
  backgroundReplayNative,
  liveUpdate,
  observeStep,
  observeText,
  replayedText,
} from "../src/backend/acp-helpers-native";

const cases: string[] = [];

const message = (text: string, messageId: string | null = null): SessionUpdate => ({
  sessionUpdate: "agent_message_chunk",
  content: { type: "text", text },
  messageId,
});
const thought = (text: string, messageId: string | null = null): SessionUpdate => ({
  sessionUpdate: "agent_thought_chunk",
  content: { type: "text", text },
  messageId,
});
const tool = (toolCallId: string): SessionUpdate => ({
  sessionUpdate: "tool_call_update",
  toolCallId,
  status: "completed",
});
const key = (id: string) => id.replace(/:run$/u, "");
const thread = {
  shownIds: new Set(["seen"]),
  shownTail: { text: "Hello world", thought: "déjà" },
  backgroundSkipUntil: 0,
};
const history = [tool("seen:run"), thought("dé"), message("Hello"), thought(" jà"), message("world"), message("fresh")];
assert.equal(backgroundReplayNative([message("unknown", "new")], thread, null), null);
assert.equal(backgroundReplayNative(history.slice(0, 5), thread, null, key), null);
assert.equal(afterShownTail(history, 1, thread.shownTail), 5);
assert.equal(afterShownTail([thought("dé"), tool("cut"), thought("jà")], 0, thread.shownTail), 1);
assert.equal(afterShownTail([message("Hello!"), message("world")], 0, thread.shownTail), 0);
cases.push("anchor and interleaved thought and answer matching");

const planned = backgroundReplayNative(history, thread, null, key);
assert.ok(planned?.action === "replay");
assert.deepEqual(
  planned.entries.filter(({ required }) => !required),
  [{ required: null, update: message("fresh", "loaded:seen:5") }],
);
assert.equal(planned.entries[0]?.required, "seen:run");
assert.deepEqual(history[5], message("fresh"));
cases.push("synthetic IDs and live tool key");

const skipped = backgroundReplayNative(
  [...history, tool("work:run"), message("one", "id"), message("two", "id"), thought("next")],
  { ...thread, backgroundSkipUntil: Number.MAX_SAFE_INTEGER },
  null,
  key,
);
assert.deepEqual(skipped, { action: "mark", ids: ["loaded:seen:5", "work", "id", "loaded:work:1"], reset: true });
cases.push("skip window and first appearance order");

const growing = {
  leadingThought: { messageId: "seen", hidden: "<think>" },
  textMessageId: "seen",
  text: "first\n\nstart",
  textMessageStart: 7,
  toolItems: { size: 0 },
};
const loaded = [message("<think>st", "seen"), thought("internal", "seen"), message("art + 😀", "seen")];
assert.equal(replayedText(loaded, "seen"), "<think>start + 😀");
const grown = backgroundReplayNative(loaded, thread, growing);
assert.ok(grown?.action === "replay");
assert.deepEqual(
  grown.entries.filter(({ required }) => !required),
  [{ required: null, update: message(" + 😀", "seen") }],
);
assert.equal(backgroundReplayNative([message("different", "seen")], thread, growing), null);
cases.push("growing reply with hidden prefix and changed text");

const open = backgroundReplayNative(
  [tool("seen:run"), tool("seen:run")],
  thread,
  { ...growing, toolItems: { size: 1 } },
  key,
);
assert.ok(open?.action === "replay");
const pending = new Set(["seen:run"]);
const sent: SessionUpdate[] = [];
for (const { required, update } of open.entries) {
  if (required && !pending.has(required)) continue;
  sent.push(update);
  if (update.sessionUpdate === "tool_call_update") pending.delete(update.toolCallId);
}
assert.deepEqual(sent, [tool("seen:run")]);
cases.push("tool completion during replay");

const large = "x".repeat(70_000);
const overflow = backgroundReplayNative([message(`<think>start${large}`, "seen")], thread, growing);
assert.ok(overflow?.action === "replay");
assert.deepEqual(overflow.entries[0], { required: null, update: message(large, "seen") });
cases.push("replayed text over 64 KiB");

const live = { shownIds: new Set<string>(), shownTail: { text: "", thought: "" } };
const flags = { retry: false, pending: false, failure: false, state: false };
assert.equal(liveUpdate(live, tool("seen:run"), key, flags), "none");
liveUpdate(live, thought("déjà"), key, flags);
liveUpdate(live, message("Hello world"), key, flags);
liveUpdate(live, tool("seen:run"), key, flags);
assert.deepEqual(live.shownIds, thread.shownIds);
assert.deepEqual(live.shownTail, thread.shownTail);
assert.deepEqual(backgroundReplayNative(history, { ...live, backgroundSkipUntil: 0 }, null, key), planned);
liveUpdate(live, message("new", "other"), key, flags);
assert.deepEqual(live.shownTail, { text: "", thought: "" });
assert.equal(live.shownIds.has("other"), true);
cases.push("live shown IDs and replay use the same tool keys");

const pendingRetry = { ...flags, pending: true };
assert.equal(liveUpdate(live, message("retry", "notice"), key, { ...flags, retry: true }), "notice");
assert.equal(live.shownIds.has("notice"), false);
assert.equal(
  liveUpdate(live, { sessionUpdate: "available_commands_update", availableCommands: [] }, key, {
    ...pendingRetry,
    state: true,
  }),
  "none",
);
assert.equal(liveUpdate(live, message("failed"), key, { ...pendingRetry, failure: true }), "failure");
assert.equal(liveUpdate(live, thought("working"), key, pendingRetry), "recovered");
assert.deepEqual(live.shownTail, { text: "failed", thought: "working" });
liveUpdate(live, message("no tracking", "inactive"), undefined, flags);
assert.equal(live.shownIds.has("inactive"), false);
cases.push("retry notices, retained state and recovery");

function state(): Pick<AcpTurn, "unprompted" | "repeatedTexts" | "recentSteps"> {
  return { unprompted: false, recentSteps: [], repeatedTexts: new Map() };
}
const turn = state();
const long = "😀".repeat(20);
for (let index = 0; index < 7; index++) {
  assert.equal(observeText(turn, "thought", ` ${long} `), null);
  assert.equal(observeText(turn, "commentary", "a".repeat(39)), null);
}
assert.equal(observeText(turn, "thought", long), "error.agent.repeatedStepStopped");
assert.equal(turn.repeatedTexts.has("commentary"), false);
turn.unprompted = true;
assert.equal(observeText(turn, "thought", long), null);
assert.equal(observeStep(turn, "skip", { type: "toolCall" }, "x", false), null);
assert.equal(turn.recentSteps.length, 0);
cases.push("UTF-16 text threshold and unprompted turns");

turn.unprompted = false;
const read = { type: "toolCall", name: "read", arguments: { path: "sample" }, result: "result" };
assert.equal(observeStep(turn, "call", read, "unused", false), null);
assert.equal(turn.repeatedTexts.size, 0);
observeText(turn, "thought", long);
observeStep(turn, "call", { ...read, result: "different" }, "unused", false);
assert.equal(turn.recentSteps.length, 1);
assert.equal(turn.repeatedTexts.size, 1);
observeStep(turn, "same", read, "unused", false);
assert.equal(turn.repeatedTexts.size, 1);
observeStep(turn, "wait", { ...read, arguments: { command: "sleep 1" } }, null, false);
assert.equal(turn.repeatedTexts.size, 0);
assert.equal(turn.recentSteps.length, 0);
cases.push("duplicate calls, changed output and successful waits");

for (let index = 0; index < 10; index++) {
  const reason = observeStep(turn, String(index), { type: "toolCall", name: "poll", error: index % 2 }, null, true);
  assert.equal(reason, index === 9 ? "error.agent.toolLoopStopped" : null);
}
cases.push("five failed cycles of two steps");

const cycle = state();
observeStep(cycle, "first", read, null, false);
for (let index = 0; index < 24; index++) {
  const reason = observeStep(cycle, String(index), { ...read, result: index % 3 }, null, false);
  assert.equal(reason, index === 23 ? "error.agent.repeatedStepStopped" : null);
}
assert.equal(cycle.recentSteps.length, 24);
assert.equal(cycle.recentSteps[0]?.id, "0");
cases.push("eight successful cycles and the 24-step history limit");

const out = join(import.meta.dirname, "..", ".openbot-build", "acp-background-replay-e2e");
mkdirSync(out, { recursive: true });
const report = { ok: true, passed: cases.length, cases };
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify(report)}\n`);
