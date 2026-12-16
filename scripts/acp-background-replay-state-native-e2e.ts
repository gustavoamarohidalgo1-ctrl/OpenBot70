import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeDocument, requireNative } from "../src/backend/native-request";
import { bridgeValue } from "../src/backend/rust-backend";

const out = join(import.meta.dirname, "..", ".openbot-build", "acp-background-replay-state-native-e2e");
mkdirSync(out, { recursive: true });

function call<T>(payload: DynamicRecord): T {
  return requireNative(nativeDocument<T>("json", JSON.stringify(bridgeValue(payload))));
}

const created = call<{ readonly instance: number }>({ op: "acpClient.create" });
const instance = created.instance;
assert.equal(call<boolean>({ op: "acpClient.backgroundHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "acpClient.backgroundBegin", instance, threadId: "thread-1", token: "token-1" });
assert.equal(call<boolean>({ op: "acpClient.backgroundHas", instance, threadId: "thread-1" }), true);
call<null>({ op: "acpClient.backgroundPush", instance, threadId: "thread-1", update: { sessionUpdate: "a" } });
call<null>({ op: "acpClient.backgroundPush", instance, threadId: "thread-1", update: { sessionUpdate: "b" } });
assert.deepEqual(
  call<Array<{ sessionUpdate: string }> | null>({
    op: "acpClient.backgroundUpdates",
    instance,
    threadId: "thread-1",
    token: "token-1",
  }),
  [{ sessionUpdate: "a" }, { sessionUpdate: "b" }],
);
call<null>({ op: "acpClient.backgroundBegin", instance, threadId: "thread-1", token: "token-2" });
call<null>({ op: "acpClient.backgroundPush", instance, threadId: "thread-1", update: { sessionUpdate: "c" } });
assert.deepEqual(
  call<Array<{ sessionUpdate: string }> | null>({
    op: "acpClient.backgroundUpdates",
    instance,
    threadId: "thread-1",
    token: "token-2",
  }),
  [{ sessionUpdate: "c" }],
);
call<null>({ op: "acpClient.backgroundDeleteActive", instance, threadId: "thread-1" });
assert.equal(call<boolean>({ op: "acpClient.backgroundHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "acpClient.backgroundPush", instance, threadId: "thread-1", update: { sessionUpdate: "d" } });
assert.deepEqual(
  call<Array<{ sessionUpdate: string }> | null>({
    op: "acpClient.backgroundUpdates",
    instance,
    threadId: "thread-1",
    token: "token-2",
  }),
  [{ sessionUpdate: "c" }],
);
call<null>({ op: "acpClient.backgroundRelease", instance, threadId: "thread-1", token: "token-1" });
assert.equal(
  call<Array<{ sessionUpdate: string }> | null>({
    op: "acpClient.backgroundUpdates",
    instance,
    threadId: "thread-1",
    token: "token-1",
  }),
  null,
);
call<null>({ op: "acpClient.backgroundRelease", instance, threadId: "thread-1", token: "token-2" });
assert.equal(
  call<Array<{ sessionUpdate: string }> | null>({
    op: "acpClient.backgroundUpdates",
    instance,
    threadId: "thread-1",
    token: "token-2",
  }),
  null,
);
call<null>({ op: "acpClient.drop", instance });
const report = { ok: true, cases: 8 };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
