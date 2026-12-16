import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { BrowserSnapshot } from "@openbot/contracts/ipc";
import { Cause, Effect, Exit } from "effect";
import { boundSerializedSnapshot } from "../src/backend/browser-cdp-snapshot";
import { boundSerializedSnapshotAsync } from "../src/backend/browser-snapshot-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-snapshot-bound-native-e2e");
const BINARY = resolve(
  import.meta.dirname,
  "../native/target/release",
  process.platform === "win32" ? "openbot-browser-snapshot.exe" : "openbot-browser-snapshot",
);
const LIMIT = 128 * 1024;

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

mkdirSync(OUT, { recursive: true });
if (!isFile(BINARY)) {
  const built = spawnSync(
    "cargo",
    [
      "build",
      "--release",
      "--manifest-path",
      resolve(import.meta.dirname, "../native/Cargo.toml"),
      "-p",
      "openbot-browser-snapshot",
    ],
    { stdio: "inherit" },
  );
  if (built.status !== 0) throw new Error("The browser snapshot binary did not build.");
}

function snapshot(overrides: Partial<BrowserSnapshot> = {}): BrowserSnapshot {
  return {
    tabId: "tab-1",
    revision: 1,
    title: "Page",
    url: "https://example.test/",
    loading: false,
    viewport: { mode: "fill", width: 800, height: 600, deviceScaleFactor: 1, preset: null },
    text: "",
    elements: [],
    truncated: false,
    focus: null,
    diagnostics: [],
    actions: [],
    ...overrides,
  };
}

function clone(value: BrowserSnapshot): BrowserSnapshot {
  return structuredClone(value);
}

function element(name: string, index: number): BrowserSnapshot["elements"][number] {
  return {
    ref: `e1:n${index}`,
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

interface Case {
  readonly name: string;
  readonly make: () => BrowserSnapshot;
}

const cases: Case[] = [
  { name: "under limit", make: () => snapshot({ text: "hello", elements: [element("Go", 1)] }) },
  { name: "huge text", make: () => snapshot({ text: "a".repeat(300_000) }) },
  {
    name: "text then elements",
    make: () =>
      snapshot({
        text: "b".repeat(100_000),
        elements: Array.from({ length: 200 }, (_unused, index) => element("x".repeat(2_000), index)),
      }),
  },
  {
    name: "elements only",
    make: () =>
      snapshot({
        elements: Array.from({ length: 200 }, (_unused, index) => element("y".repeat(2_000), index)),
      }),
  },
  {
    name: "diagnostics then actions",
    make: () =>
      snapshot({
        diagnostics: Array.from({ length: 60 }, () => ({
          timestamp: "t",
          kind: "network" as const,
          level: "info" as const,
          message: "d".repeat(4_000),
        })),
        actions: Array.from({ length: 60 }, () => ({
          timestamp: "t",
          action: "click",
          outcome: "success" as const,
          target: "a".repeat(4_000),
        })),
      }),
  },
  { name: "exceeds limit", make: () => snapshot({ title: "t".repeat(200_000) }) },
  { name: "unicode text", make: () => snapshot({ text: "é😀".repeat(60_000) }) },
];

const results: { name: string; mode: string }[] = [];

function runTs(input: BrowserSnapshot): { ok: true; value: BrowserSnapshot } | { ok: false; error: string } {
  const value = clone(input);
  try {
    boundSerializedSnapshot(value);
    return { ok: true, value };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

async function runNative(
  input: BrowserSnapshot,
): Promise<{ ok: true; value: BrowserSnapshot } | { ok: false; error: string }> {
  const exit = await Effect.runPromiseExit(boundSerializedSnapshotAsync(clone(input)));
  if (Exit.isSuccess(exit)) return { ok: true, value: exit.value };
  return { ok: false, error: Cause.pretty(exit.cause) };
}

async function runCase(entry: Case, mode: "native" | "fallback"): Promise<void> {
  const expected = runTs(entry.make());
  const actual = await runNative(entry.make());
  if (!expected.ok) {
    assert.equal(actual.ok, false, `${entry.name}: native must fail too`);
    assert.ok(!actual.ok && actual.error.includes(expected.error), `${entry.name}: error text`);
  } else {
    assert.equal(actual.ok, true, `${entry.name}: native must succeed`);
    if (actual.ok && expected.ok) {
      assert.equal(JSON.stringify(actual.value), JSON.stringify(expected.value), `${entry.name}: snapshot`);
      assert.ok(Buffer.byteLength(JSON.stringify(actual.value)) <= LIMIT, `${entry.name}: within limit`);
    }
  }
  results.push({ name: entry.name, mode });
}

for (const entry of cases) await runCase(entry, "native");

const storedPath = process.env.OPENBOT_BROWSER_SNAPSHOT_PATH;
process.env.OPENBOT_BROWSER_SNAPSHOT_PATH = resolve(
  import.meta.dirname,
  "../native/target/release/openbot-missing-binary",
);
for (const entry of cases) await runCase(entry, "fallback");
if (storedPath === undefined) delete process.env.OPENBOT_BROWSER_SNAPSHOT_PATH;
else process.env.OPENBOT_BROWSER_SNAPSHOT_PATH = storedPath;

process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED = "1";
for (const entry of cases.slice(0, 3)) await runCase(entry, "fallback");
delete process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED;

const report = { cases: results.length, entries: results, binary: BINARY };
writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`browser-snapshot-bound-native-e2e: ${results.length} case runs passed\n`);
