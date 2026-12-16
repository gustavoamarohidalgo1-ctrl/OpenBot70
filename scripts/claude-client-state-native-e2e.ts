import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeDocument, requireNative } from "../src/backend/native-request";
import { bridgeValue } from "../src/backend/rust-backend";

const out = join(import.meta.dirname, "..", ".openbot-build", "claude-client-state-native-e2e");
mkdirSync(out, { recursive: true });

function call<T>(payload: DynamicRecord): T {
  return requireNative(nativeDocument<T>("json", JSON.stringify(bridgeValue(payload))));
}

const created = call<{ readonly instance: number }>({ op: "claudeClient.create" });
const instance = created.instance;
assert.deepEqual(
  call<{ found: false } | { found: true; value: unknown }>({ op: "claudeClient.capabilityGet", instance, model: "m1" }),
  {
    found: false,
  },
);
assert.equal(call<string | null>({ op: "claudeClient.sdkValueGet", instance, model: "m1" }), null);
call<null>({
  op: "claudeClient.replaceModels",
  instance,
  effortCapabilities: [
    ["m1", { supported: ["low", "high"], defaultEffort: "high" }],
    ["m2", null],
  ],
  sdkValues: [
    ["m1", "sdk-m1"],
    ["m2", ""],
  ],
});
assert.deepEqual(call<{ found: true; value: unknown }>({ op: "claudeClient.capabilityGet", instance, model: "m1" }), {
  found: true,
  value: { supported: ["low", "high"], defaultEffort: "high" },
});
assert.deepEqual(call<{ found: true; value: unknown }>({ op: "claudeClient.capabilityGet", instance, model: "m2" }), {
  found: true,
  value: null,
});
assert.equal(call<string | null>({ op: "claudeClient.sdkValueGet", instance, model: "m1" }), "sdk-m1");
assert.equal(call<string | null>({ op: "claudeClient.sdkValueGet", instance, model: "m2" }), "");
assert.equal(call<boolean>({ op: "claudeClient.missingSessionHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "claudeClient.missingSessionAdd", instance, threadId: "thread-1" });
assert.equal(call<boolean>({ op: "claudeClient.missingSessionHas", instance, threadId: "thread-1" }), true);
call<null>({ op: "claudeClient.missingSessionClear", instance });
assert.equal(call<boolean>({ op: "claudeClient.missingSessionHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "claudeClient.missingSessionAdd", instance, threadId: "thread-2" });
call<null>({ op: "claudeClient.missingSessionDelete", instance, threadId: "thread-2" });
assert.equal(call<boolean>({ op: "claudeClient.missingSessionHas", instance, threadId: "thread-2" }), false);
assert.equal(call<boolean>({ op: "claudeClient.sandboxlessHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "claudeClient.sandboxlessAdd", instance, threadId: "thread-1" });
assert.equal(call<boolean>({ op: "claudeClient.sandboxlessHas", instance, threadId: "thread-1" }), true);
call<null>({ op: "claudeClient.sandboxlessDelete", instance, threadId: "thread-1" });
assert.equal(call<boolean>({ op: "claudeClient.sandboxlessHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "claudeClient.sandboxlessAdd", instance, threadId: "thread-1" });
call<null>({ op: "claudeClient.sandboxlessClear", instance });
assert.equal(call<boolean>({ op: "claudeClient.sandboxlessHas", instance, threadId: "thread-1" }), false);
call<null>({ op: "claudeClient.replaceModels", instance, effortCapabilities: [], sdkValues: [] });
assert.deepEqual(call<{ found: false }>({ op: "claudeClient.capabilityGet", instance, model: "m1" }), {
  found: false,
});
assert.equal(call<number | null>({ op: "claudeClient.cacheTtlGet", instance, threadId: "thread-1" }), null);
call<null>({ op: "claudeClient.cacheTtlSet", instance, threadId: "thread-1", value: 3600000 });
assert.equal(call<number | null>({ op: "claudeClient.cacheTtlGet", instance, threadId: "thread-1" }), 3600000);
call<null>({ op: "claudeClient.cacheTtlDelete", instance, threadId: "thread-1" });
assert.equal(call<number | null>({ op: "claudeClient.cacheTtlGet", instance, threadId: "thread-1" }), null);
call<null>({ op: "claudeClient.cacheTtlSet", instance, threadId: "thread-2", value: 10 });
call<null>({ op: "claudeClient.cacheTtlClear", instance });
assert.equal(call<number | null>({ op: "claudeClient.cacheTtlGet", instance, threadId: "thread-2" }), null);
assert.equal(
  call<{ readonly loggedIn: boolean } | null>({ op: "claudeClient.authStatusGet", key: "e2e-status" }),
  null,
);
call<null>({
  op: "claudeClient.authStatusSet",
  key: "e2e-status",
  value: { loggedIn: true },
});
assert.deepEqual(call<{ readonly loggedIn: boolean } | null>({ op: "claudeClient.authStatusGet", key: "e2e-status" }), {
  loggedIn: true,
});
call<null>({
  op: "claudeClient.authStatusSet",
  key: "e2e-status",
  value: { loggedIn: false },
});
assert.deepEqual(call<{ readonly loggedIn: boolean } | null>({ op: "claudeClient.authStatusGet", key: "e2e-status" }), {
  loggedIn: false,
});
call<null>({ op: "claudeClient.drop", instance });
const report = { ok: true, cases: 17 };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
