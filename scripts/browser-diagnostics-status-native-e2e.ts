import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect } from "effect";
import { BrowserDiagnostics } from "../src/backend/browser-diagnostics";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-diagnostics-status-native-e2e");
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

type Operation = { readonly addError: string } | { readonly addInfo: string } | "take" | "deliver";

interface Case {
  readonly name: string;
  readonly operations: readonly Operation[];
}

const error = (message: string): Operation => ({ addError: message });
const info = (message: string): Operation => ({ addInfo: message });

const cases: Case[] = [
  { name: "empty takes", operations: ["take", "take"] },
  {
    name: "mixed levels",
    operations: [info("quiet"), error("first"), error("second"), "take", "take"],
  },
  {
    name: "delivered window",
    operations: [error("a"), error("b"), "take", error("c"), "deliver", "take", error("d"), "take"],
  },
  {
    name: "delivered ahead",
    operations: [error("e1"), error("e2"), "deliver", "take"],
  },
  {
    name: "five cap",
    operations: [
      error("e0"),
      error("e1"),
      error("e2"),
      error("e3"),
      error("e4"),
      error("e5"),
      error("e6"),
      error("e7"),
      "take",
      error("e8"),
      error("e9"),
      error("e10"),
      "take",
    ],
  },
  {
    name: "info does not count as error",
    operations: [info("i1"), info("i2"), error("real"), "take"],
  },
];

const results: { name: string; mode: string }[] = [];

function applyOperation(diagnostics: BrowserDiagnostics, operation: Operation): void {
  if (operation === "deliver") {
    diagnostics.delivered(diagnostics.snapshot().cursor);
    return;
  }
  if (operation === "take") return;
  if ("addError" in operation) {
    diagnostics.add({ kind: "console", level: "error", message: operation.addError });
    return;
  }
  diagnostics.add({ kind: "console", level: "info", message: operation.addInfo });
}

function stripEntries(entries: readonly { timestamp: string }[]): string {
  return JSON.stringify(
    entries.map((entry) => {
      const { timestamp: _timestamp, ...rest } = entry;
      return rest;
    }),
  );
}

async function runCase(entry: Case, mode: "native" | "fallback"): Promise<void> {
  const expectedSource = new BrowserDiagnostics();
  const actualSource = new BrowserDiagnostics();
  for (const operation of entry.operations) {
    applyOperation(expectedSource, operation);
    applyOperation(actualSource, operation);
    if (operation !== "take") continue;
    const expected = stripEntries(expectedSource.takeStatusErrors());
    const actual = stripEntries(await Effect.runPromise(actualSource.takeStatusErrorsAsync()));
    assert.equal(actual, expected, `${entry.name}: take`);
  }
  assert.equal(
    stripEntries(actualSource.snapshot().diagnostics),
    stripEntries(expectedSource.snapshot().diagnostics),
    `${entry.name}: state after takes`,
  );
  results.push({ name: entry.name, mode });
}

for (const entry of cases) await runCase(entry, "native");

process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED = "1";
for (const entry of cases) await runCase(entry, "fallback");
delete process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED;

const report = { cases: results.length, entries: results, binary: BINARY };
writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`browser-diagnostics-status-native-e2e: ${results.length} case runs passed\n`);
