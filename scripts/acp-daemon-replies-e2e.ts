import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { foldDaemonReplies } from "../src/backend/acp-daemon-client-native";
import type { AcpReplyEvent } from "../src/backend/acp-flavor";

const cases: string[] = [];
const event = (reply: string, failure: string | null = null): AcpReplyEvent => ({
  sessionId: "synthetic",
  reply,
  failure,
});

function stream(...eventReplies: AcpReplyEvent[]) {
  const state: Parameters<typeof foldDaemonReplies>[0] = {
    eventReplies,
    eventRetries: 0,
    retryingModel: false,
    replyFailure: null,
  };
  const progress: (number | null)[] = [];
  const feed = (kind: "delta" | "completed", text: string) =>
    foldDaemonReplies(state, kind, text, (attempt) => progress.push(attempt));
  return { state, progress, feed };
}

const retry = event("retry");
const failed = event("retry", "request failed");
const delta = stream(retry, failed);
assert.equal(delta.feed("delta", "retry now").matched, false);
assert.equal(delta.feed("delta", "retry").matched, true);
assert.deepEqual(delta.state.eventReplies, [failed]);
assert.equal(delta.state.retryingModel, true);
assert.equal(delta.feed("delta", "retry").matched, true);
assert.equal(delta.state.replyFailure, failed);
assert.equal(delta.state.retryingModel, true);
assert.deepEqual(delta.progress, [1]);
cases.push("delta consumes only the first exact match and retains a later failure");

const recovered = stream(event("one"), event("two"));
recovered.feed("delta", "one");
recovered.feed("delta", "two");
assert.deepEqual(recovered.feed("delta", "answer"), { matched: false, text: "answer" });
recovered.feed("delta", "continued");
assert.deepEqual(recovered.progress, [1, 2, null]);
assert.equal(recovered.state.retryingModel, false);
assert.equal(recovered.state.eventRetries, 2);
cases.push("retry count and single recovery on the next ordinary delta");

const missing = event("absent");
const interleaved = stream(missing, event("[1]"), event("abc"), event("[2]"));
interleaved.state.eventRetries = 4;
assert.deepEqual(interleaved.feed("completed", "☀️a[1]bc🌎[2]!"), { matched: true, text: "☀️🌎!" });
assert.deepEqual(interleaved.progress, [5, 6, 7, null]);
assert.deepEqual(interleaved.state.eventReplies, [missing]);
assert.equal(interleaved.state.retryingModel, false);
cases.push("each retry removal changes the next match and preserves surrounding Unicode");

const inline = stream(failed, event("later"));
assert.deepEqual(inline.feed("completed", "retry with an answer"), { matched: true, text: "retry with an answer" });
assert.equal(inline.state.replyFailure, null);
assert.deepEqual(inline.state.eventReplies, [event("later")]);
assert.deepEqual(inline.progress, []);
cases.push("inline failure leaves answer visible");

const final = stream(event("[busy]"), failed);
assert.deepEqual(final.feed("completed", "ok retry[busy]"), { matched: true, text: "ok " });
assert.equal(final.state.replyFailure, failed);
assert.deepEqual(final.state.eventReplies, []);
assert.deepEqual(final.progress, [1, null]);
cases.push("removing a retry exposes a terminal failure");

const duplicates = stream(event("r"), event("r"));
assert.deepEqual(duplicates.feed("completed", "rrr"), { matched: true, text: "r" });
assert.deepEqual(duplicates.progress, [1, 2, null]);
cases.push("repeated events remove one occurrence each");

const large = "é".repeat(70000);
const long = stream(event("drop"));
assert.equal(long.feed("completed", `${large}drop!`).text, `${large}!`);
assert.deepEqual(long.progress, [1, null]);
cases.push("large multibyte answer exceeds 64 KiB");

const out = join(import.meta.dirname, "..", ".openbot-build", "acp-daemon-replies-e2e");
mkdirSync(out, { recursive: true });
const report = { ok: true, passed: cases.length, cases };
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify(report)}\n`);
