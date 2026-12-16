import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  callConversationRuntimeNative,
  operations as conversationRuntimeOps,
  textSizeNative,
} from "../src/backend/agent/conversation-runtime-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/conversation-runtime-native-e2e");

function libraryFile(): "openbot_native.dll" | "libopenbot_native.dylib" | "libopenbot_native.so" {
  if (process.platform === "win32") return "openbot_native.dll";
  if (process.platform === "darwin") return "libopenbot_native.dylib";
  return "libopenbot_native.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function check(name: string, run: () => void): void {
  let pass = true;
  try {
    run();
  } catch {
    pass = false;
  }
  results.push({ name, pass });
}

function cacheSession() {
  const runtime = callConversationRuntimeNative<{ instance: number }>({ op: "runtimeCreate" });
  assert.ok(runtime);
  const { instance } = runtime;
  function call<T>(op: string, fields: DynamicRecord = {}) {
    const result = callConversationRuntimeNative<T>({ instance, op, ...fields });
    assert.ok(result);
    return result;
  }
  return {
    store(key: string, usedAt: number, messages: DynamicRecord[], activeTurnId: string | null = null) {
      return call<{ snapshot: DynamicRecord }>("runtimeCacheStore", {
        key,
        usedAt,
        snapshot: { agentId: "agent", threadId: key, activeTurnId, revision: 0, messages },
        messageLimit: 100,
        cacheBytesLimit: 100_000,
        mailboxLimit: 10,
      }).snapshot;
    },
    bytes: () => call<{ bytes: number }>("runtimeCacheBytes").bytes,
    touch: (agentId: string, now: number) => call("runtimeTouchSnapshot", { agentId, now, read: true }),
    order: (totalBytesLimit = 0) => call<{ keys: string[] }>("runtimeEvictionOrder", { totalBytesLimit }).keys,
    evict: (key: string, snapshot: DynamicRecord, totalBytesLimit = 0) =>
      call<{ action: string; overBudget: boolean; removedIndices?: number[] }>("runtimeEvictCacheEntry", {
        key,
        snapshot,
        totalBytesLimit,
        mailboxLimit: 10,
      }),
  };
}

function directChecks(): void {
  const answer = { id: "m1", turnId: "t1", status: "completed", text: "Hola 🦀" };
  check("cache-order-after-read-and-replacement", () => {
    const cache = cacheSession();
    const side = cache.store("e:side", 10, [answer]);
    cache.store("a:first", 10, [answer]);
    cache.store("a:second", 10, [answer]);
    cache.store("a:first", 10, [answer]);
    assert.deepEqual(cache.order(cache.bytes()), []);
    assert.deepEqual(cache.order(), ["a:first", "a:second", "e:side"]);
    cache.touch("first", 20);
    assert.deepEqual(cache.order(), ["a:second", "e:side", "a:first"]);
    assert.equal(cache.evict("e:side", side, cache.bytes() - 1).overBudget, false);
    assert.deepEqual(cache.order(), ["a:second", "a:first"]);
  });
  check("cache-protects-unsaved-and-pending-messages", () => {
    const cache = cacheSession();
    const original = cache.store("a:agent", 1, [answer]);
    const bytes = cache.bytes();
    const edited = { ...original, messages: [{ ...answer, text: "Chao 🦀" }] };
    assert.equal(cache.evict("a:agent", edited).action, "keep");
    assert.equal(cache.bytes(), bytes);
    assert.equal(cache.evict("a:agent", original).action, "drop");
    assert.equal(cache.bytes(), 0);
    for (const pending of [
      { delivery: { status: "queued" } },
      { exchange: { direction: "outgoing", deliveries: [{ status: "running" }] } },
    ]) {
      const waiting = cache.store("a:agent", 2, [{ ...answer, ...pending }]);
      assert.equal(cache.evict("a:agent", waiting).action, "keep");
      const emptyTurn = cache.store("a:agent", 3, [answer, { ...answer, id: "pending", ...pending }], "");
      assert.equal(cache.evict("a:agent", emptyTurn).action, "keep");
    }
  });
  check("cache-trims-history-and-retains-the-active-turn", () => {
    const cache = cacheSession();
    const active = { ...answer, id: "m2", turnId: "t2", status: "streaming" };
    const snapshot = cache.store("e:active", 1, [answer, active], "t2");
    const bytes = cache.bytes();
    const result = cache.evict("e:active", snapshot, bytes - 1);
    assert.equal(result.action, "trim");
    assert.deepEqual(result.removedIndices, [0]);
    assert.equal(result.overBudget, false);
    assert.ok(cache.bytes() < bytes);
    assert.equal(cache.evict("e:active", { ...snapshot, messages: [active] }).action, "keep");
  });
  check("public-thread-before-and-after-provider-binding", () => {
    const runtime = callConversationRuntimeNative<{ instance: number }>({ op: "runtimeCreate" });
    assert.ok(runtime);
    const { instance } = runtime;
    const externalThreadId = "provider-session";
    const publicThread = (storeThreadId: string | null, hasExecution = false) =>
      callConversationRuntimeNative<{ value: string }>({
        op: "runtimePublicThread",
        instance,
        fallback: externalThreadId,
        hasExecution,
        storeThreadId,
      })?.value;
    assert.equal(publicThread(null), externalThreadId);
    assert.equal(publicThread("stored-thread"), "stored-thread");
    assert.equal(publicThread("stored-thread", true), externalThreadId);
    callConversationRuntimeNative({
      op: "runtimeThreadBind",
      instance,
      externalThreadId,
      agentId: "agent",
      publicThreadId: "bound-thread",
    });
    assert.equal(publicThread("stored-thread"), "bound-thread");
    callConversationRuntimeNative({ op: "runtimeThreadUnbind", instance, externalThreadId });
    assert.equal(publicThread("stored-thread"), "stored-thread");
  });
  check("message-classifiers", () => {
    assert.strictEqual(conversationRuntimeOps.isMailboxMessageNative({ hasDelivery: false, hasExchange: true }), true);
    assert.strictEqual(
      conversationRuntimeOps.isMailboxMessageNative({ hasDelivery: false, hasExchange: false }),
      false,
    );
    assert.strictEqual(
      conversationRuntimeOps.hasActiveDeliveryNative({ deliveryStatus: "running", direction: null, statuses: [] }),
      true,
    );
    assert.strictEqual(
      conversationRuntimeOps.hasActiveDeliveryNative({
        deliveryStatus: null,
        direction: "outgoing",
        statuses: ["completed", "queued"],
      }),
      true,
    );
    assert.strictEqual(
      conversationRuntimeOps.hasActiveDeliveryNative({
        deliveryStatus: null,
        direction: "incoming",
        statuses: ["queued"],
      }),
      false,
    );
    assert.strictEqual(
      conversationRuntimeOps.isActiveMessageNative({ turnId: "t1", status: "completed", activeTurnId: "t1" }),
      true,
    );
    assert.strictEqual(
      conversationRuntimeOps.isActiveMessageNative({ turnId: null, status: "streaming", activeTurnId: null }),
      false,
    );
    assert.strictEqual(textSizeNative(2, [3, 4]), 9);
  });
  check("mailbox-kept", () => {
    assert.deepStrictEqual(
      conversationRuntimeOps.mailboxKeptNative({
        older: [
          { createdAt: "2026-01-01T00:00:00Z", isMailbox: true, hasActive: false },
          { createdAt: "2026-01-02T00:00:00Z", isMailbox: true, hasActive: true },
          { createdAt: "2026-01-03T00:00:00Z", isMailbox: false, hasActive: false },
        ],
        recent: [{ createdAt: "2026-01-04T00:00:00Z", isMailbox: false, hasActive: false }],
        active: [],
        limit: 10,
      }),
      { kept: [1], dropOlder: false },
    );
    assert.deepStrictEqual(
      conversationRuntimeOps.mailboxKeptNative({
        older: [{ createdAt: "2026-01-01T00:00:00Z", isMailbox: false, hasActive: false }],
        recent: [],
        active: [],
        limit: 10,
      }),
      { kept: [], dropOlder: true },
    );
    assert.deepStrictEqual(
      conversationRuntimeOps.mailboxKeptNative({
        older: [{ createdAt: "2026-01-01T00:00:00Z", isMailbox: true, hasActive: false }],
        recent: [{ createdAt: "2026-01-02T00:00:00Z", isMailbox: true, hasActive: false }],
        active: [],
        limit: 1,
      }),
      { kept: [], dropOlder: false },
    );
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_NATIVE_REQUEST_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `conversation runtime library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_CONVERSATION_RUNTIME_DISABLED = "1";
  const disabledUndefined =
    conversationRuntimeOps.isMailboxMessageNative({ hasDelivery: true, hasExchange: false }) === undefined &&
    conversationRuntimeOps.hasActiveDeliveryNative({ deliveryStatus: null, direction: null, statuses: [] }) ===
      undefined &&
    conversationRuntimeOps.isActiveMessageNative({ turnId: null, status: "completed", activeTurnId: null }) ===
      undefined &&
    textSizeNative(0, []) === undefined &&
    conversationRuntimeOps.mailboxKeptNative({ older: [], recent: [], active: [], limit: 1 }) === undefined;
  delete process.env.OPENBOT_CONVERSATION_RUNTIME_DISABLED;
  results.push({ name: "direct-disabled-undefined", pass: disabledUndefined });

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
