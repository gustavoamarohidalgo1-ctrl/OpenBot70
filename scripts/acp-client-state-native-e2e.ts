import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeDocument, requireNative } from "../src/backend/native-request";
import { bridgeValue } from "../src/backend/rust-backend";

const out = join(import.meta.dirname, "..", ".openbot-build", "acp-client-state-native-e2e");
mkdirSync(out, { recursive: true });

function call<T>(payload: DynamicRecord): T {
  return requireNative(nativeDocument<T>("json", JSON.stringify(bridgeValue(payload))));
}

const created = call<{ readonly instance: number }>({ op: "acpClient.create" });
const instance = created.instance;
call<null>({ op: "acpClient.closedMark", instance, sessionId: "session-a", now: 1000, ttlMs: 100 });
assert.equal(
  call<boolean>({ op: "acpClient.closedRecently", instance, sessionId: "session-a", now: 1099, ttlMs: 100 }),
  true,
);
assert.equal(
  call<boolean>({ op: "acpClient.closedRecently", instance, sessionId: "session-a", now: 1100, ttlMs: 100 }),
  false,
);
call<null>({ op: "acpClient.closedMark", instance, sessionId: "session-b", now: 1110, ttlMs: 100 });
assert.equal(
  call<boolean>({ op: "acpClient.closedRecently", instance, sessionId: "session-a", now: 1110, ttlMs: 100 }),
  false,
);
assert.equal(
  call<boolean>({ op: "acpClient.closedRecently", instance, sessionId: "session-b", now: 1110, ttlMs: 100 }),
  true,
);
call<null>({ op: "acpClient.closedDelete", instance, sessionId: "session-b" });
assert.equal(
  call<boolean>({ op: "acpClient.closedRecently", instance, sessionId: "session-b", now: 1110, ttlMs: 100 }),
  false,
);
call<null>({ op: "acpClient.permissionCancelAdd", instance, call: "call-1" });
call<null>({ op: "acpClient.permissionCancelAdd", instance, call: "call-2" });
assert.equal(call<boolean>({ op: "acpClient.permissionCancelDelete", instance, call: "call-1" }), true);
assert.equal(call<boolean>({ op: "acpClient.permissionCancelDelete", instance, call: "call-1" }), false);
call<null>({ op: "acpClient.permissionCancelClear", instance });
assert.equal(call<boolean>({ op: "acpClient.permissionCancelDelete", instance, call: "call-2" }), false);
call<null>({ op: "acpClient.discardedAdd", instance, sessionId: "discard-a" });
call<null>({ op: "acpClient.discardedAdd", instance, sessionId: "discard-b" });
assert.deepEqual(call<string[]>({ op: "acpClient.discardedTake", instance }), ["discard-a", "discard-b"]);
assert.deepEqual(call<string[]>({ op: "acpClient.discardedTake", instance }), []);
assert.equal(call<boolean>({ op: "acpClient.openingTurnHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "acpClient.openingTurnBegin", instance, threadId: "thread-1" });
call<null>({ op: "acpClient.openingTurnBegin", instance, threadId: "thread-1" });
call<null>({ op: "acpClient.openingTurnBegin", instance, threadId: "thread-2" });
assert.equal(call<boolean>({ op: "acpClient.openingTurnHas", instance, threadId: "thread-1" }), true);
assert.deepEqual(call<string[]>({ op: "acpClient.openingTurnKeys", instance }), ["thread-1", "thread-2"]);
call<null>({ op: "acpClient.openingTurnEnd", instance, threadId: "thread-1" });
assert.equal(call<boolean>({ op: "acpClient.openingTurnHas", instance, threadId: "thread-1" }), true);
call<null>({ op: "acpClient.openingTurnEnd", instance, threadId: "thread-1" });
assert.equal(call<boolean>({ op: "acpClient.openingTurnHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "acpClient.openingTurnEnd", instance, threadId: "thread-2" });
assert.deepEqual(call<string[]>({ op: "acpClient.openingTurnKeys", instance }), []);
call<null>({ op: "acpClient.subagentSet", instance, turnId: "turn-1", threadId: "thread-1" });
call<null>({ op: "acpClient.subagentSet", instance, turnId: "turn-2", threadId: "thread-1" });
call<null>({ op: "acpClient.subagentSet", instance, turnId: "turn-3", threadId: "thread-2" });
assert.equal(call<string | null>({ op: "acpClient.subagentGet", instance, turnId: "turn-2" }), "thread-1");
assert.deepEqual(call<Array<[string, string]>>({ op: "acpClient.subagentEntries", instance }), [
  ["turn-1", "thread-1"],
  ["turn-2", "thread-1"],
  ["turn-3", "thread-2"],
]);
call<null>({ op: "acpClient.subagentDelete", instance, turnId: "turn-1" });
assert.equal(call<string | null>({ op: "acpClient.subagentGet", instance, turnId: "turn-1" }), null);
assert.deepEqual(call<Array<[string, string]>>({ op: "acpClient.subagentEntries", instance }), [
  ["turn-2", "thread-1"],
  ["turn-3", "thread-2"],
]);
call<null>({ op: "acpClient.drop", instance });
const report = { ok: true, cases: 12 };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
