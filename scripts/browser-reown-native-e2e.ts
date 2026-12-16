import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect } from "effect";
import { reownStoredTabsNative } from "../src/backend/browser-snapshot-native";
import { type BrowserTabOwner, reownStoredBrowserTab, type StoredBrowserTab } from "../src/backend/browser-state";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-reown-native-e2e");
const BINARY = resolve(
  import.meta.dirname,
  "../native/target/release",
  process.platform === "win32" ? "openbot-browser-snapshot.exe" : "openbot-browser-snapshot",
);
const UUID = "11111111-1111-4111-8111-111111111111";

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

const agentA: BrowserTabOwner = { id: "agent-1", threadId: "agent-1:main" };
const agentB: BrowserTabOwner = { id: "agent-2", threadId: "agent-2:main" };
const generated: BrowserTabOwner = { id: `agent-${UUID}`, threadId: `agent-${UUID}:main` };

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
  readonly agents: readonly BrowserTabOwner[];
}

const cases: Case[] = [
  { name: "both owners null", tabs: [tab()], agents: [agentA] },
  {
    name: "exact id thread moved",
    tabs: [tab({ ownerAgentId: "agent-1", ownerThreadId: "old-thread" })],
    agents: [agentA],
  },
  {
    name: "thread match claim",
    tabs: [tab({ ownerAgentId: "ghost", ownerThreadId: "agent-2:main" })],
    agents: [agentA, agentB],
  },
  {
    name: "legacy agent claim",
    tabs: [tab({ ownerAgentId: `bot-${UUID}`, ownerThreadId: "somewhere" })],
    agents: [generated],
  },
  {
    name: "legacy thread claim",
    tabs: [tab({ ownerAgentId: "ghost", ownerThreadId: `bot-${UUID}:main` })],
    agents: [generated],
  },
  {
    name: "id claim beats thread claim",
    tabs: [tab({ ownerAgentId: "agent-2", ownerThreadId: "agent-1:main" })],
    agents: [agentA, agentB],
  },
  { name: "no owner unchanged", tabs: [tab({ ownerAgentId: "ghost", ownerThreadId: "nowhere" })], agents: [agentA] },
  {
    name: "null agent stays null",
    tabs: [tab({ ownerAgentId: null, ownerThreadId: "agent-1:main" })],
    agents: [{ id: "agent-9", threadId: "agent-1:main" }],
  },
  {
    name: "non generated agent id",
    tabs: [tab({ ownerAgentId: "agent-123", ownerThreadId: "old" })],
    agents: [{ id: "agent-123", threadId: "new-thread" }],
  },
  {
    name: "batch alignment",
    tabs: [
      tab({ id: "t1", ownerAgentId: "agent-1", ownerThreadId: "old" }),
      tab({ id: "t2" }),
      tab({ id: "t3", ownerAgentId: `bot-${UUID}`, ownerThreadId: `bot-${UUID}:main` }),
    ],
    agents: [agentA, generated],
  },
  { name: "empty tabs", tabs: [], agents: [agentA] },
  { name: "empty agents", tabs: [tab({ ownerAgentId: "agent-1", ownerThreadId: "x" })], agents: [] },
];

const results: { name: string; mode: string }[] = [];

async function runCase(entry: Case, mode: "native" | "fallback"): Promise<void> {
  const expected = entry.tabs.map((saved) => reownStoredBrowserTab(saved, entry.agents));
  const actual = await Effect.runPromise(reownStoredTabsNative(entry.tabs, entry.agents));
  if (mode === "native") {
    assert.deepEqual(actual, expected, `${entry.name}: tabs`);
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
process.stdout.write(`browser-reown-native-e2e: ${results.length} case runs passed\n`);
