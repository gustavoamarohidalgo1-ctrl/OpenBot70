import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AgentMemorySelection } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { agentMemorySelectionNative } from "../src/backend/agent-memory-store-native";

function decodeSelection(row: DynamicRecord): AgentMemorySelection {
  const native = agentMemorySelectionNative(row);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-memory-store-native-e2e");

function libraryFile():
  | "openbot_agent_memory_store.dll"
  | "libopenbot_agent_memory_store.dylib"
  | "libopenbot_agent_memory_store.so" {
  if (process.platform === "win32") return "openbot_agent_memory_store.dll";
  if (process.platform === "darwin") return "libopenbot_agent_memory_store.dylib";
  return "libopenbot_agent_memory_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Outcome = { readonly value: AgentMemorySelection } | { readonly error: string };

function outcome(run: () => AgentMemorySelection): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function selectionRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    memory_id: "memory-1",
    inclusion: "essential",
    user_controlled: 1,
    revision: 3,
    ...overrides,
  };
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

const CASES: readonly DecodeCase[] = [
  { name: "selection-essential-user", run: () => outcome(() => decodeSelection(selectionRow())) },
  {
    name: "selection-searchable-agent",
    run: () => outcome(() => decodeSelection(selectionRow({ inclusion: "searchable", user_controlled: 0 }))),
  },
  {
    name: "selection-invalid-inclusion-throws",
    run: () => outcome(() => decodeSelection(selectionRow({ inclusion: "bogus" }))),
  },
  {
    name: "selection-numeric-memory-throws",
    run: () => outcome(() => decodeSelection(selectionRow({ memory_id: 5 }))),
  },
  {
    name: "selection-string-user-controlled-throws",
    run: () => outcome(() => decodeSelection(selectionRow({ user_controlled: "1" }))),
  },
  {
    name: "selection-float-revision",
    run: () => outcome(() => decodeSelection(selectionRow({ revision: 2.5 }))),
  },
  {
    name: "selection-missing-revision-throws",
    run: () => {
      const { revision: _revision, ...row } = selectionRow();
      return outcome(() => decodeSelection(row));
    },
  },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_AGENT_MEMORY_STORE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_AGENT_MEMORY_STORE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_AGENT_MEMORY_STORE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_AGENT_MEMORY_STORE_DISABLED;
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_AGENT_MEMORY_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `agent memory store library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  let directPass = agentMemorySelectionNative(selectionRow())?.memoryId === "memory-1";
  process.env.OPENBOT_AGENT_MEMORY_STORE_DISABLED = "1";
  directPass = directPass && agentMemorySelectionNative(selectionRow()) === undefined;
  delete process.env.OPENBOT_AGENT_MEMORY_STORE_DISABLED;
  results.push({ name: "direct-native-and-disabled", pass: directPass });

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
