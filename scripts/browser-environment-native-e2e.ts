import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { BrowserBounds, BrowserEnvironment } from "@openbot/contracts/ipc";
import { Cause, Effect, Exit } from "effect";
import { BrowserOperationError } from "../src/backend/browser-effects";
import { resolveEnvironmentAsync } from "../src/backend/browser-snapshot-native";

const resolveEnvironment = (...args: Parameters<typeof resolveEnvironmentAsync>) =>
  Effect.runSync(resolveEnvironmentAsync(...args));

import type { BrowserToolArguments } from "../src/backend/browser-tools";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-environment-native-e2e");
const BINARY = resolve(
  import.meta.dirname,
  "../native/target/release",
  process.platform === "win32" ? "openbot-browser-snapshot.exe" : "openbot-browser-snapshot",
);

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

type EnvironmentArgs = BrowserToolArguments<"set_environment">;

const fillCurrent: BrowserEnvironment = {
  viewport: { mode: "fill", width: 1200, height: 800, deviceScaleFactor: 1, preset: null },
  colorScheme: "system",
  reducedMotion: false,
};

const customCurrent: BrowserEnvironment = {
  viewport: { mode: "custom", width: 1000, height: 700, deviceScaleFactor: 2, preset: "desktop" },
  colorScheme: "dark",
  reducedMotion: true,
};

const bounds: BrowserBounds = { x: 0, y: 0, width: 1600, height: 900 };

interface Case {
  readonly name: string;
  readonly args: EnvironmentArgs;
  readonly current: BrowserEnvironment;
  readonly bounds: BrowserBounds;
}

function args(overrides: Partial<EnvironmentArgs> = {}): EnvironmentArgs {
  return { tabId: "tab-1", ...overrides };
}

const cases: Case[] = [
  { name: "empty on fill", args: args(), current: fillCurrent, bounds },
  { name: "empty on custom", args: args(), current: customCurrent, bounds },
  { name: "preset desktop", args: args({ preset: "desktop" }), current: fillCurrent, bounds },
  { name: "preset tablet", args: args({ preset: "tablet" }), current: customCurrent, bounds },
  { name: "preset mobile", args: args({ preset: "mobile" }), current: fillCurrent, bounds },
  { name: "preset fill", args: args({ preset: "fill" }), current: customCurrent, bounds },
  { name: "fill with scale", args: args({ preset: "fill", deviceScaleFactor: 2 }), current: fillCurrent, bounds },
  { name: "custom preset width only", args: args({ preset: "custom", width: 800 }), current: customCurrent, bounds },
  { name: "explicit size", args: args({ width: 500, height: 400 }), current: fillCurrent, bounds },
  { name: "scale only on fill", args: args({ deviceScaleFactor: 3 }), current: fillCurrent, bounds },
  { name: "scale only on custom", args: args({ deviceScaleFactor: 0.5 }), current: customCurrent, bounds },
  { name: "rounding", args: args({ width: 500.4, height: 399.6 }), current: customCurrent, bounds },
  {
    name: "scheme and motion override",
    args: args({ colorScheme: "light", reducedMotion: false }),
    current: customCurrent,
    bounds,
  },
  { name: "desktop with width", args: args({ preset: "desktop", width: 2000 }), current: fillCurrent, bounds },
  { name: "width too small", args: args({ width: 100 }), current: customCurrent, bounds },
  { name: "height too small", args: args({ height: 200 }), current: customCurrent, bounds },
  {
    name: "physical pixels",
    args: args({ width: 16_384, height: 16_384, deviceScaleFactor: 1 }),
    current: customCurrent,
    bounds,
  },
  { name: "scale too large", args: args({ deviceScaleFactor: 5 }), current: customCurrent, bounds },
  {
    name: "fill with zero bounds",
    args: args({ preset: "fill" }),
    current: customCurrent,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
  },
];

const results: { name: string; mode: string }[] = [];

type Outcome = { ok: true; value: BrowserEnvironment } | { ok: false; error: string };

function runTs(entry: Case): Outcome {
  try {
    return { ok: true, value: resolveEnvironment(entry.args, entry.current, entry.bounds) };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

async function runNative(entry: Case): Promise<Outcome> {
  const exit = await Effect.runPromiseExit(resolveEnvironmentAsync(entry.args, entry.current, entry.bounds));
  if (Exit.isSuccess(exit)) return { ok: true, value: exit.value };
  const failure = Cause.squash(exit.cause);
  if (failure instanceof BrowserOperationError && failure.cause instanceof Error) {
    return { ok: false, error: failure.cause.message };
  }
  return { ok: false, error: Cause.pretty(exit.cause) };
}

async function runCase(entry: Case, mode: "native" | "fallback"): Promise<void> {
  const expected = runTs(entry);
  const actual = await runNative(entry);
  assert.equal(actual.ok, expected.ok, `${entry.name}: outcome`);
  if (expected.ok && actual.ok) {
    assert.deepEqual(actual.value, expected.value, `${entry.name}: environment`);
  } else if (!expected.ok && !actual.ok) {
    assert.equal(actual.error, expected.error, `${entry.name}: error`);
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
process.stdout.write(`browser-environment-native-e2e: ${results.length} case runs passed\n`);
