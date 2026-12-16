import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect } from "effect";
import { tabSessionsNative } from "../src/backend/browser-snapshot-native";
import { type StoredBrowserTab, storedTabSession } from "../src/backend/browser-state";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-tab-sessions-native-e2e");
const BINARY = resolve(
  import.meta.dirname,
  "../native/target/release",
  process.platform === "win32" ? "openbot-browser-snapshot.exe" : "openbot-browser-snapshot",
);
const HEX32 = "0123456789abcdef0123456789abcdef";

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

function tab(overrides: Partial<StoredBrowserTab> = {}): StoredBrowserTab {
  return {
    id: "tab-1",
    url: "https://example.test/",
    ownerThreadId: null,
    ownerAgentId: null,
    ...overrides,
  };
}

interface Case {
  readonly name: string;
  readonly tabs: readonly StoredBrowserTab[];
}

const cases: Case[] = [
  { name: "profile only", tabs: [tab({ profile: HEX32 })] },
  { name: "agent session only", tabs: [tab({ agentSession: HEX32 })] },
  { name: "both prefers profile", tabs: [tab({ agentSession: HEX32, profile: "f".repeat(32) })] },
  { name: "neither", tabs: [tab()] },
  {
    name: "mixed batch",
    tabs: [
      tab({ id: "a", profile: HEX32 }),
      tab({ id: "b", agentSession: HEX32 }),
      tab({ id: "c" }),
      tab({ id: "d", agentSession: HEX32, profile: "e".repeat(32) }),
    ],
  },
  { name: "empty list", tabs: [] },
];

const results: { name: string; mode: string }[] = [];

async function runCase(entry: Case, mode: "native" | "fallback"): Promise<void> {
  const actual = await Effect.runPromise(tabSessionsNative(entry.tabs));
  if (mode === "native") {
    assert.deepEqual(
      actual,
      entry.tabs.map((saved) => storedTabSession(saved) ?? null),
      `${entry.name}: sessions`,
    );
  } else {
    assert.equal(actual, null, `${entry.name}: fallback engages`);
  }
  results.push({ name: entry.name, mode });
}

for (const entry of cases) await runCase(entry, "native");

process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED = "1";
for (const entry of cases) await runCase(entry, "fallback");
delete process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED;

const report = { cases: results.length, entries: results, binary: BINARY };
writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`browser-tab-sessions-native-e2e: ${results.length} case runs passed\n`);
