import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeDocument, requireNative } from "../src/backend/native-request";
import { bridgeValue } from "../src/backend/rust-backend";

const out = join(import.meta.dirname, "..", ".openbot-build", "pi-daemon-client-state-native-e2e");
mkdirSync(out, { recursive: true });

function call<T>(payload: DynamicRecord): T {
  return requireNative(nativeDocument<T>("json", JSON.stringify(bridgeValue(payload))));
}

const created = call<{ readonly instance: number }>({ op: "piDaemonClient.create" });
const instance = created.instance;
assert.deepEqual(call<string[]>({ op: "piDaemonClient.secretList", instance }), []);
call<null>({ op: "piDaemonClient.secretAdd", instance, value: "secret-a" });
call<null>({ op: "piDaemonClient.secretAddMany", instance, values: ["secret-a", "secret-b"] });
assert.equal(call<boolean>({ op: "piDaemonClient.secretHas", instance, value: "secret-a" }), true);
assert.deepEqual(call<string[]>({ op: "piDaemonClient.secretList", instance }), ["secret-a", "secret-b"]);
call<null>({ op: "piDaemonClient.secretClear", instance });
assert.deepEqual(call<string[]>({ op: "piDaemonClient.secretList", instance }), []);
assert.equal(call<number | null>({ op: "piDaemonClient.cacheTtlGet", instance, threadId: "thread-1" }), null);
call<null>({ op: "piDaemonClient.cacheTtlSet", instance, threadId: "thread-1", value: 3600000 });
assert.equal(call<number | null>({ op: "piDaemonClient.cacheTtlGet", instance, threadId: "thread-1" }), 3600000);
call<null>({ op: "piDaemonClient.cacheTtlDelete", instance, threadId: "thread-1" });
assert.equal(call<number | null>({ op: "piDaemonClient.cacheTtlGet", instance, threadId: "thread-1" }), null);
call<null>({ op: "piDaemonClient.drop", instance });
const report = { ok: true, cases: 8 };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
