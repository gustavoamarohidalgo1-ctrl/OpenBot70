import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeDocument, requireNative } from "../src/backend/native-request";
import { bridgeValue } from "../src/backend/rust-backend";

const out = join(import.meta.dirname, "..", ".openbot-build", "pi-client-state-native-e2e");
mkdirSync(out, { recursive: true });

function call<T>(payload: DynamicRecord): T {
  return requireNative(nativeDocument<T>("json", JSON.stringify(bridgeValue(payload))));
}

const created = call<{ readonly instance: number }>({ op: "piClient.create" });
const instance = created.instance;
assert.deepEqual(call<string[]>({ op: "piClient.secretList", instance }), []);
call<null>({ op: "piClient.secretAdd", instance, value: "secret-a" });
call<null>({ op: "piClient.secretAddMany", instance, values: ["secret-a", "secret-b"] });
assert.equal(call<boolean>({ op: "piClient.secretHas", instance, value: "secret-a" }), true);
assert.deepEqual(call<string[]>({ op: "piClient.secretList", instance }), ["secret-a", "secret-b"]);
call<null>({ op: "piClient.secretClear", instance });
assert.deepEqual(call<string[]>({ op: "piClient.secretList", instance }), []);
assert.equal(call<number | null>({ op: "piClient.cacheTtlGet", instance, threadId: "thread-1" }), null);
call<null>({ op: "piClient.cacheTtlSet", instance, threadId: "thread-1", value: 3600000 });
assert.equal(call<number | null>({ op: "piClient.cacheTtlGet", instance, threadId: "thread-1" }), 3600000);
call<null>({ op: "piClient.cacheTtlSet", instance, threadId: "thread-1", value: 60000 });
assert.equal(call<number | null>({ op: "piClient.cacheTtlGet", instance, threadId: "thread-1" }), 60000);
call<null>({ op: "piClient.cacheTtlDelete", instance, threadId: "thread-1" });
assert.equal(call<number | null>({ op: "piClient.cacheTtlGet", instance, threadId: "thread-1" }), null);
call<null>({ op: "piClient.drop", instance });
const report = { ok: true, cases: 9 };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
