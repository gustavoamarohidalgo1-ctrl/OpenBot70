import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { BrowserElement, BrowserSnapshot } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { boundSerializedSnapshot, collectBoundedSnapshot, cssObjectMatch } from "../src/backend/browser-cdp-snapshot";
import type { SendCommand } from "../src/backend/browser-cdp-values";
import { runBrowserScript } from "../src/backend/browser-script";
import { deliverSnapshotAsync } from "../src/backend/browser-snapshot-native";

const deliverSnapshot = (...args: Parameters<typeof deliverSnapshotAsync>) =>
  Effect.runSync(deliverSnapshotAsync(...args));

import { nativeStringFilter } from "../src/backend/native-request";

const output = resolve(import.meta.dirname, "../.openbot-build/browser-snapshot-plan-parity-e2e");
const limit = 128 * 1024;
const route = nativeStringFilter("openbot_native_browser_snapshot_v1");
const modes = [
  "OPENBOT_BROWSER_CDP_SNAPSHOT_DISABLED",
  "OPENBOT_BROWSER_SNAPSHOT_DELIVERY_DISABLED",
  "OPENBOT_BROWSER_SCRIPT_DISABLED",
];
const previous = new Map(modes.map((key) => [key, process.env[key]]));
const verified: string[] = [];

function native(operation: string, maximum: number, input: unknown): readonly unknown[] {
  const reply = route([operation, maximum, JSON.stringify(input)].join("\n"));
  assert.ok(reply, `The Rust browser operation must return a result for ${operation}`);
  const result = JSON.parse(reply);
  assert.ok(Array.isArray(result));
  return result;
}

function selectMode(disabled: boolean) {
  for (const key of modes) process.env[key] = disabled ? "1" : "0";
}

function snapshot(overrides: Partial<BrowserSnapshot> = {}): BrowserSnapshot {
  return {
    tabId: "t",
    revision: 1,
    title: "Test",
    url: "https://example.test/",
    loading: false,
    viewport: { mode: "fill", width: 1280, height: 720, deviceScaleFactor: 1, preset: null },
    text: "",
    elements: [],
    truncated: false,
    focus: null,
    diagnostics: [],
    actions: [],
    ...overrides,
  };
}

function element(ref: string, name: string): BrowserElement {
  return {
    ref,
    role: "button",
    name,
    description: "",
    tag: "button",
    value: null,
    states: [],
    disabled: false,
    bounds: null,
    frame: null,
  };
}

function checkBounds(name: string, source: BrowserSnapshot) {
  const fallback = structuredClone(source);
  selectMode(true);
  boundSerializedSnapshot(fallback);
  assert.deepEqual(native("bound", limit, source), [
    fallback.text.length,
    fallback.elements.length,
    source.diagnostics.length - fallback.diagnostics.length,
    source.actions.length - fallback.actions.length,
  ]);
  const actual = structuredClone(source);
  const original = actual.elements;
  const first = original[0];
  selectMode(false);
  boundSerializedSnapshot(actual);
  assert.deepEqual(actual, fallback);
  assert.equal(actual.elements, original);
  if (actual.elements.length > 0) assert.equal(actual.elements[0], first);
  assert.ok(Buffer.byteLength(JSON.stringify(actual)) <= limit);
  verified.push(name);
}

function runBounds() {
  checkBounds("full snapshot", snapshot({ text: "Under budget" }));
  checkBounds("UTF-8 budget", snapshot({ text: "é ".repeat(50000) }));
  checkBounds("escaped text", snapshot({ text: 'a"\\\t\n'.repeat(20000) }));
  checkBounds(
    "text and trailing elements",
    snapshot({
      text: "start",
      elements: Array.from({ length: 120 }, (_, index) => element(String(index), "x".repeat(1500))),
    }),
  );
  checkBounds(
    "diagnostics and actions",
    snapshot({
      diagnostics: Array.from({ length: 60 }, (_, index) => ({
        timestamp: String(index),
        kind: "load",
        level: "info",
        message: "z".repeat(4000),
      })),
      actions: Array.from({ length: 50 }, (_, index) => ({
        timestamp: String(index),
        action: "click",
        outcome: "success",
        target: "a".repeat(4000),
      })),
    }),
  );
  const cut = snapshot({ text: "😀" });
  cut.title = "x".repeat(limit - Buffer.byteLength(JSON.stringify(cut)) + cut.title.length + 1);
  const copy = structuredClone(cut);
  selectMode(true);
  boundSerializedSnapshot(copy);
  selectMode(false);
  boundSerializedSnapshot(cut);
  assert.deepEqual(copy, cut);
  verified.push("UTF-16 split fallback");
  for (const disabled of [false, true]) {
    selectMode(disabled);
    assert.throws(
      () => boundSerializedSnapshot(snapshot({ title: "a".repeat(limit + 1) })),
      /Browser snapshot exceeds its serialized size limit/,
    );
  }
  verified.push("irreducible snapshot");
}

function delivery(disabled: boolean) {
  selectMode(disabled);
  const reader = { threadId: "thread", turnId: "turn", full: false };
  const first = snapshot({
    elements: [
      element("1:main:1", "Keep ".repeat(60)),
      element("1:main:2", "Before"),
      element("1:main:3", "Removed"),
      element("1:main:4", "Stale"),
    ],
  });
  const initial = deliverSnapshot(first, undefined, reader, 1, () => true);
  const changed = snapshot({
    revision: 2,
    elements: [
      element("2:main:1", "Keep ".repeat(60)),
      element("2:main:2", "After"),
      element("2:main:4", "Stale"),
      element("2:main:5", "New"),
    ],
  });
  return deliverSnapshot(changed, initial.delivered, reader, 1, (ref) => ref !== "1:main:4");
}

function runDelivery() {
  assert.deepEqual(
    native("references", 2, [
      ["23:child:1", "legacy"],
      ["23:child:1 Foo 😀", "legacy Example"],
    ]),
    [
      ["child:1", "23:child:1", "Foo 😀"],
      ["legacy", "legacy", "Example"],
    ],
  );
  const result = delivery(false);
  assert.deepEqual(result, delivery(true));
  assert.equal(result.delivered.elements.get("main:1")?.ref, "1:main:1");
  assert.equal(result.delivered.elements.get("main:4")?.ref, "2:main:4");
  assert.ok("diff" in result.payload);
  assert.deepEqual(result.payload.diff.removed, ["1:main:3"]);
  verified.push("reference reuse, expiry and removal");
}

const tree = {
  frame: { id: "root", securityOrigin: "a" },
  childFrames: [
    { frame: { id: "same", securityOrigin: "a" }, childFrames: [{ frame: { id: "nested", securityOrigin: "b" } }] },
    { frame: { id: "cross", securityOrigin: "c" }, childFrames: [{ frame: { id: "inner", securityOrigin: "c" } }] },
  ],
};
const descriptors = [
  { name: "10", value: { objectId: "late" } },
  { name: "length", value: { objectId: "ignored" } },
  { name: "02", value: { objectId: "first" } },
  { name: "2", value: { objectId: "second" } },
  { name: "3", value: {} },
  { name: "1", value: { objectId: "early" } },
];

async function collect(disabled: boolean) {
  selectMode(disabled);
  const contexts: string[] = [];
  const released: string[] = [];
  const send: SendCommand = (method, params) => {
    if (method === "Page.getFrameTree") return Effect.succeed({ frameTree: tree });
    if (method === "Page.createIsolatedWorld") {
      contexts.push(String(params?.frameId));
      return Effect.succeed({ executionContextId: contexts.length });
    }
    if (method === "Runtime.evaluate") return Effect.succeed({ result: { objectId: "matches" } });
    if (method === "Runtime.getProperties") return Effect.succeed({ result: descriptors });
    if (method === "Runtime.releaseObject") released.push(String(params?.objectId));
    return Effect.succeed({});
  };
  const ids = await Effect.runPromise(cssObjectMatch(send, "a", undefined, 3));
  await Effect.runPromise(
    collectBoundedSnapshot(
      (method, params) => (method === "Runtime.evaluate" ? Effect.succeed({ result: {} }) : send(method, params)),
      [{}],
      1,
      false,
    ),
  );
  return { ids, contexts, released };
}

async function runCollection() {
  const ids = ["early", "first", "second"];
  assert.deepEqual(native("collection", 3, descriptors), ids);
  assert.deepEqual(native("contexts", 2, tree), ["cross", "nested"]);
  assert.deepEqual(native("contexts", 1, tree), ["cross"]);
  const result = await collect(false);
  assert.deepEqual(result, await collect(true));
  assert.deepEqual(result, { ids, contexts: ["root", "cross", "nested", "root"], released: ["matches"] });
  verified.push("frame order, descriptor order and release");
}

async function script(disabled: boolean, source: string) {
  selectMode(disabled);
  return Effect.runPromise(
    runBrowserScript({
      script: source,
      currentUrl: () => "https://example.test/index",
      maxSteps: 2,
      timeoutMs: 5000,
      runStep: () => Effect.succeed({ status: "ok" as const, value: "done" }),
    }),
  );
}

async function runScripts() {
  const source =
    'const url = new URL("/next", location.href); url.hash = "ok"; return [url.href,await snapshot(),"@{0}"];';
  const success = await script(false, source);
  assert.deepEqual(success, await script(true, source));
  assert.equal(success.status, "completed");
  assert.deepEqual(success.value, ["https://example.test/next#ok", "done", "@{0}"]);
  const error = 'throw new Error("expected");';
  const failed = await script(false, error);
  assert.deepEqual(failed, await script(true, error));
  assert.equal(failed.status, "failed");
  verified.push("script resolution and rejection");
}

try {
  runBounds();
  runDelivery();
  await runCollection();
  await runScripts();
  await mkdir(output, { recursive: true });
  await writeFile(resolve(output, "report.json"), `${JSON.stringify({ verified }, null, 2)}\n`);
  process.stdout.write(`Browser checks passed ${verified.length}\n`);
} finally {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
