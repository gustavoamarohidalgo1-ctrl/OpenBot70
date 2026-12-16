import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Cause, Effect, Exit } from "effect";
import { BrowserOperationError } from "../src/backend/browser-effects";
import { shortcutPlanNative } from "../src/backend/browser-snapshot-native";

const shortcutPlan = (shortcut: string, platform: string) => Effect.runSync(shortcutPlanNative(shortcut, platform));

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-shortcut-native-e2e");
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

interface Case {
  readonly name: string;
  readonly shortcut: string;
  readonly platform: string;
}

const cases: Case[] = [
  { name: "control c", shortcut: "Control+C", platform: "linux" },
  { name: "cmd shift p darwin", shortcut: "cmd+shift+p", platform: "darwin" },
  { name: "shift a", shortcut: "Shift+A", platform: "linux" },
  { name: "shift one", shortcut: "Shift+1", platform: "linux" },
  { name: "enter", shortcut: "Enter", platform: "linux" },
  { name: "escape alias", shortcut: "esc", platform: "linux" },
  { name: "f5", shortcut: "F5", platform: "linux" },
  { name: "f24", shortcut: "f24", platform: "darwin" },
  { name: "space alias", shortcut: "Space", platform: "linux" },
  { name: "single letter", shortcut: "a", platform: "linux" },
  { name: "single upper", shortcut: "A", platform: "linux" },
  { name: "single digit", shortcut: "1", platform: "linux" },
  { name: "multi char word", shortcut: "ab", platform: "linux" },
  { name: "control backquote", shortcut: "Control+`", platform: "linux" },
  { name: "meta arrowup darwin", shortcut: "Meta+ArrowUp", platform: "darwin" },
  { name: "meta arrowup linux", shortcut: "Meta+ArrowUp", platform: "linux" },
  { name: "control home darwin", shortcut: "Control+Home", platform: "darwin" },
  { name: "alt tab", shortcut: "Alt+Tab", platform: "linux" },
  { name: "shift alone", shortcut: "Shift", platform: "linux" },
  { name: "empty", shortcut: "", platform: "linux" },
  { name: "spaces only", shortcut: "   ", platform: "linux" },
  { name: "plus only", shortcut: "+", platform: "linux" },
  { name: "trailing plus", shortcut: "Control+", platform: "linux" },
  { name: "too many parts", shortcut: "Control+Shift+Alt+Meta+A+B", platform: "linux" },
  { name: "bad modifier", shortcut: "Hyper+A", platform: "linux" },
  { name: "bad key chars", shortcut: "Control+Bad Key!", platform: "linux" },
  { name: "unicode key", shortcut: "Control+é", platform: "linux" },
  { name: "long key", shortcut: `Control+${"a".repeat(21)}`, platform: "linux" },
];

const results: { name: string; mode: string }[] = [];

type Outcome = { ok: true; plan: ReturnType<typeof shortcutPlan> } | { ok: false; error: string };

function runTs(entry: Case): Outcome {
  try {
    return { ok: true, plan: shortcutPlan(entry.shortcut, entry.platform) };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

async function runNative(entry: Case): Promise<Outcome> {
  const exit = await Effect.runPromiseExit(shortcutPlanNative(entry.shortcut, entry.platform));
  if (Exit.isSuccess(exit)) return { ok: true, plan: exit.value };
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
    assert.deepEqual(actual.plan, expected.plan, `${entry.name}: plan`);
  } else if (!expected.ok && !actual.ok) {
    assert.equal(actual.error, expected.error, `${entry.name}: error`);
  }
  results.push({ name: entry.name, mode });
}

for (const entry of cases) await runCase(entry, "native");

process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED = "1";
for (const entry of cases) await runCase(entry, "fallback");
delete process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED;

const report = { cases: results.length, entries: results, binary: BINARY };
writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`browser-shortcut-native-e2e: ${results.length} case runs passed\n`);
