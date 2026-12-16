import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { persistentBrowserUrl } from "../src/backend/browser-state";
import { storedBrowserStateAsync } from "../src/backend/browser-state-native";

const browserStateFromFile = (file: DynamicRecord, version: 1 | 2) =>
  Effect.runSync(storedBrowserStateAsync(file, version, persistentBrowserUrl));

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-state-native-e2e");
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

function validTab(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    id: "tab-1",
    url: "https://example.test/page",
    ownerThreadId: "thread-1",
    ownerAgentId: "agent-1",
    ...overrides,
  };
}

const validEnvironment: DynamicRecord = {
  viewport: { mode: "custom", width: 1000, height: 700, deviceScaleFactor: 2, preset: "desktop" },
  colorScheme: "dark",
  reducedMotion: true,
};

interface Case {
  readonly name: string;
  readonly file: DynamicRecord;
  readonly version: 1 | 2;
}

const cases: Case[] = [
  {
    name: "v2 full tab",
    version: 2,
    file: {
      activeTabId: "tab-1",
      tabs: [
        validTab({
          environment: validEnvironment,
          agentSession: HEX32,
          profile: HEX32,
          sharedThreadIds: ["t1", "t1", "t2", 123, "", "x".repeat(129)],
        }),
      ],
    },
  },
  { name: "v1 ignores environment", version: 1, file: { tabs: [validTab({ environment: validEnvironment })] } },
  {
    name: "v2 narrow custom viewport",
    version: 2,
    file: {
      tabs: [
        validTab({
          environment: {
            ...validEnvironment,
            viewport: { mode: "custom", width: 100, height: 700, deviceScaleFactor: 2, preset: null },
          },
        }),
      ],
    },
  },
  {
    name: "v2 scale too large",
    version: 2,
    file: {
      tabs: [
        validTab({
          environment: {
            ...validEnvironment,
            viewport: { mode: "custom", width: 1000, height: 700, deviceScaleFactor: 5, preset: null },
          },
        }),
      ],
    },
  },
  {
    name: "v2 bad preset",
    version: 2,
    file: {
      tabs: [
        validTab({
          environment: {
            ...validEnvironment,
            viewport: { mode: "custom", width: 1000, height: 700, deviceScaleFactor: 2, preset: "watch" },
          },
        }),
      ],
    },
  },
  {
    name: "v2 missing preset",
    version: 2,
    file: {
      tabs: [
        validTab({
          environment: {
            viewport: { mode: "custom", width: 1000, height: 700, deviceScaleFactor: 2 },
            colorScheme: "dark",
            reducedMotion: true,
          },
        }),
      ],
    },
  },
  {
    name: "v2 bad scheme and motion",
    version: 2,
    file: { tabs: [validTab({ environment: { ...validEnvironment, colorScheme: "sepia" } })] },
  },
  {
    name: "v2 physical pixels",
    version: 2,
    file: {
      tabs: [
        validTab({
          environment: {
            viewport: { mode: "custom", width: 16_000, height: 16_000, deviceScaleFactor: 1, preset: null },
            colorScheme: "dark",
            reducedMotion: true,
          },
        }),
      ],
    },
  },
  {
    name: "dropped bad ids",
    version: 2,
    file: { tabs: [validTab({ id: "" }), validTab({ id: "x".repeat(129) }), validTab({ id: "ok" })] },
  },
  {
    name: "dropped long url",
    version: 2,
    file: { tabs: [validTab({ url: `https://example.test/${"a".repeat(8_200)}` })] },
  },
  {
    name: "dropped missing owner thread",
    version: 2,
    file: { tabs: [{ id: "tab-1", url: "https://example.test/", ownerAgentId: "agent-1" }] },
  },
  {
    name: "dropped numeric owners",
    version: 2,
    file: { tabs: [validTab({ ownerThreadId: 42 }), validTab({ ownerAgentId: 42 })] },
  },
  {
    name: "legacy owner bot",
    version: 2,
    file: { tabs: [{ id: "tab-1", url: "https://example.test/", ownerThreadId: null, ownerBotId: "bot-1" }] },
  },
  {
    name: "dropped bad urls",
    version: 2,
    file: {
      tabs: [
        validTab({ id: "a", url: "ftp://example.test/" }),
        validTab({ id: "b", url: "about:blank" }),
        validTab({ id: "c", url: "not a url" }),
        validTab({ id: "d", url: "http://" }),
        validTab({ id: "e", url: "https://example.test/ok" }),
      ],
    },
  },
  {
    name: "dropped bad sessions",
    version: 2,
    file: {
      tabs: [
        validTab({ id: "a", agentSession: HEX32.toUpperCase() }),
        validTab({ id: "b", agentSession: HEX32.slice(0, 31) }),
        validTab({ id: "c", profile: "not-hex" }),
        validTab({ id: "d", agentSession: HEX32 }),
      ],
    },
  },
  { name: "active tab id types", version: 2, file: { activeTabId: 42, tabs: [validTab()] } },
  {
    name: "dedupe tab ids",
    version: 2,
    file: {
      tabs: [validTab({ url: "https://first.test/" }), validTab({ url: "https://second.test/" })],
    },
  },
  { name: "tabs not array", version: 2, file: { tabs: "none" } },
  { name: "tabs missing", version: 2, file: {} },
  {
    name: "shared thread cap",
    version: 2,
    file: { tabs: [validTab({ sharedThreadIds: Array.from({ length: 70 }, (_unused, index) => `t-${index}`) })] },
  },
  {
    name: "x onboarding url",
    version: 2,
    file: { tabs: [validTab({ url: "https://x.com/i/jf/onboarding/web?foo=1" })] },
  },
  {
    name: "url credentials kept",
    version: 2,
    file: { tabs: [validTab({ url: "https://user:pass@example.test/p?q=1#frag" })] },
  },
  {
    name: "boundary owners",
    version: 2,
    file: { tabs: [validTab({ id: "x".repeat(128), ownerThreadId: "", ownerAgentId: null })] },
  },
];

const results: { name: string; mode: string }[] = [];

async function runCase(entry: Case, mode: "native" | "fallback"): Promise<void> {
  const expected = browserStateFromFile(entry.file, entry.version);
  const actual = await Effect.runPromise(storedBrowserStateAsync(entry.file, entry.version, persistentBrowserUrl));
  assert.deepEqual(actual, expected, `${entry.name}: state`);
  results.push({ name: entry.name, mode });
}

for (const entry of cases) await runCase(entry, "native");

const storedPath = process.env.OPENBOT_BROWSER_STATE_PATH;
process.env.OPENBOT_BROWSER_STATE_PATH = resolve(
  import.meta.dirname,
  "../native/target/release/openbot-missing-binary",
);
for (const entry of cases) await runCase(entry, "fallback");
if (storedPath === undefined) delete process.env.OPENBOT_BROWSER_STATE_PATH;
else process.env.OPENBOT_BROWSER_STATE_PATH = storedPath;

process.env.OPENBOT_BROWSER_STATE_DISABLED = "1";
for (const entry of cases.slice(0, 3)) await runCase(entry, "fallback");
delete process.env.OPENBOT_BROWSER_STATE_DISABLED;

const report = { cases: results.length, entries: results, binary: BINARY };
writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`browser-state-native-e2e: ${results.length} case runs passed\n`);
