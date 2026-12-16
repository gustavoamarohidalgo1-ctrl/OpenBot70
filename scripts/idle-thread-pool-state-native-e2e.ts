import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeDocument, requireNative } from "../src/backend/native-request";
import { bridgeValue } from "../src/backend/rust-backend";

const out = join(import.meta.dirname, "..", ".openbot-build", "idle-thread-pool-state-native-e2e");
mkdirSync(out, { recursive: true });

function call<T>(payload: DynamicRecord): T {
  return requireNative(nativeDocument<T>("json", JSON.stringify(bridgeValue(payload))));
}

const created = call<{ readonly instance: number }>({ op: "idleThreadPool.create" });
const instance = created.instance;
assert.equal(call<boolean>({ op: "idleThreadPool.startTurnHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "idleThreadPool.startTurnBegin", instance, threadId: "thread-1" });
call<null>({ op: "idleThreadPool.startTurnBegin", instance, threadId: "thread-1" });
assert.equal(call<boolean>({ op: "idleThreadPool.startTurnHas", instance, threadId: "thread-1" }), true);
call<null>({ op: "idleThreadPool.startTurnBegin", instance, threadId: "thread-2" });
assert.deepEqual(call<string[]>({ op: "idleThreadPool.startTurnKeys", instance }), ["thread-1", "thread-2"]);
call<null>({ op: "idleThreadPool.startTurnEnd", instance, threadId: "thread-1" });
assert.equal(call<boolean>({ op: "idleThreadPool.startTurnHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "idleThreadPool.startTurnEnd", instance, threadId: "thread-2" });
assert.deepEqual(call<string[]>({ op: "idleThreadPool.startTurnKeys", instance }), []);
call<null>({ op: "idleThreadPool.drop", instance });
const report = { ok: true, cases: 6 };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
