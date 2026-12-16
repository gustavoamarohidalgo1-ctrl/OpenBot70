import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeDocument, requireNative } from "../src/backend/native-request";
import { bridgeValue } from "../src/backend/rust-backend";

const out = join(import.meta.dirname, "..", ".openbot-build", "acp-daemon-client-state-native-e2e");
mkdirSync(out, { recursive: true });

function call<T>(payload: DynamicRecord): T {
  return requireNative(nativeDocument<T>("json", JSON.stringify(bridgeValue(payload))));
}

const created = call<{ readonly instance: number }>({ op: "acpDaemonClient.create" });
const instance = created.instance;
call<null>({ op: "acpDaemonClient.secretAdd", instance, value: "secret-a" });
call<null>({ op: "acpDaemonClient.secretAddMany", instance, values: ["secret-a", "secret-b"] });
assert.equal(call<boolean>({ op: "acpDaemonClient.secretHas", instance, value: "secret-b" }), true);
assert.deepEqual(call<string[]>({ op: "acpDaemonClient.secretList", instance }), ["secret-a", "secret-b"]);
assert.equal(call<string | null>({ op: "acpDaemonClient.subagentGet", instance, turnId: "turn-1" }), null);
call<null>({ op: "acpDaemonClient.subagentSet", instance, turnId: "turn-1", threadId: "thread-1" });
call<null>({ op: "acpDaemonClient.subagentSet", instance, turnId: "turn-2", threadId: "thread-2" });
assert.equal(call<string | null>({ op: "acpDaemonClient.subagentGet", instance, turnId: "turn-1" }), "thread-1");
assert.deepEqual(call<Array<[string, string]>>({ op: "acpDaemonClient.subagentEntries", instance }), [
  ["turn-1", "thread-1"],
  ["turn-2", "thread-2"],
]);
call<null>({ op: "acpDaemonClient.drop", instance });
const report = { ok: true, cases: 6 };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
