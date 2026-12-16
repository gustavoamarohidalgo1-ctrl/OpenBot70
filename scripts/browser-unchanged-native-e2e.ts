import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { BrowserElement } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { elementBody } from "../src/backend/browser-snapshot-delivery";
import { unchangedSinceNative } from "../src/backend/browser-snapshot-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-unchanged-native-e2e");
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

function element(overrides: Partial<BrowserElement> = {}): BrowserElement {
  return {
    ref: "e2:n1",
    role: "button",
    name: "Go",
    description: "",
    tag: "button",
    value: null,
    states: [],
    disabled: false,
    bounds: null,
    frame: null,
    ...overrides,
  };
}

interface PreviousEntry {
  readonly key: string;
  readonly element: BrowserElement;
  readonly unchangedSince?: number | undefined;
}

interface Case {
  readonly name: string;
  readonly records: readonly { ref: string; element: BrowserElement }[];
  readonly previous: readonly PreviousEntry[];
  readonly previousRevision: number | undefined;
  readonly revision: number;
}

function keyFor(previousRevision: number, ref: string): string {
  return `${previousRevision}${ref.slice(ref.indexOf(":"))}`;
}

function expectedFor(entry: Case): number[] {
  const previousRevision = entry.previousRevision;
  if (previousRevision === undefined) return entry.records.map(() => entry.revision);
  const previousByKey = new Map(entry.previous.map((previous) => [previous.key, previous]));
  return entry.records.map((record) => {
    const previous = previousByKey.get(keyFor(previousRevision, record.ref));
    if (!previous || elementBody(previous.element) !== elementBody(record.element)) return entry.revision;
    return previous.unchangedSince ?? previousRevision;
  });
}

const cases: Case[] = [
  {
    name: "no previous revision",
    records: [{ ref: "e2:n1", element: element() }],
    previous: [],
    previousRevision: undefined,
    revision: 9,
  },
  {
    name: "same element keeps since",
    records: [{ ref: "e2:n1", element: element() }],
    previous: [{ key: keyFor(5, "e2:n1"), element: element({ ref: "e1:n1" }), unchangedSince: 3 }],
    previousRevision: 5,
    revision: 9,
  },
  {
    name: "same element without since",
    records: [{ ref: "e2:n1", element: element() }],
    previous: [{ key: keyFor(5, "e2:n1"), element: element({ ref: "e1:n1" }) }],
    previousRevision: 5,
    revision: 9,
  },
  {
    name: "changed name resets",
    records: [{ ref: "e2:n1", element: element({ name: "Stop" }) }],
    previous: [{ key: keyFor(5, "e2:n1"), element: element({ ref: "e1:n1" }), unchangedSince: 3 }],
    previousRevision: 5,
    revision: 9,
  },
  {
    name: "changed bounds reset",
    records: [{ ref: "e2:n1", element: element({ bounds: { x: 1, y: 2, width: 3, height: 4 } }) }],
    previous: [{ key: keyFor(5, "e2:n1"), element: element({ ref: "e1:n1" }), unchangedSince: 3 }],
    previousRevision: 5,
    revision: 9,
  },
  {
    name: "missing previous entry",
    records: [{ ref: "e2:n9", element: element({ ref: "e2:n9" }) }],
    previous: [{ key: keyFor(5, "e2:n1"), element: element({ ref: "e1:n1" }), unchangedSince: 3 }],
    previousRevision: 5,
    revision: 9,
  },
  {
    name: "ref without colon",
    records: [{ ref: "abc", element: element({ ref: "abc" }) }],
    previous: [{ key: keyFor(5, "abc"), element: element({ ref: "xyz" }), unchangedSince: 4 }],
    previousRevision: 5,
    revision: 9,
  },
  {
    name: "batch mixed",
    records: [
      { ref: "e2:n1", element: element() },
      { ref: "e2:n2", element: element({ ref: "e2:n2", name: "New" }) },
      { ref: "e2:n3", element: element({ ref: "e2:n3" }) },
    ],
    previous: [
      { key: keyFor(5, "e2:n1"), element: element({ ref: "e1:n1" }), unchangedSince: 2 },
      { key: keyFor(5, "e2:n2"), element: element({ ref: "e1:n2", name: "Old" }), unchangedSince: 2 },
    ],
    previousRevision: 5,
    revision: 9,
  },
  { name: "empty batch", records: [], previous: [], previousRevision: 5, revision: 9 },
];

const results: { name: string; mode: string }[] = [];

async function runCase(entry: Case, mode: "native" | "fallback"): Promise<void> {
  const actual = await Effect.runPromise(
    unchangedSinceNative(entry.records, entry.previous, entry.previousRevision, entry.revision),
  );
  if (mode === "native") {
    assert.deepEqual(actual, expectedFor(entry), `${entry.name}: values`);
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
process.stdout.write(`browser-unchanged-native-e2e: ${results.length} case runs passed\n`);
