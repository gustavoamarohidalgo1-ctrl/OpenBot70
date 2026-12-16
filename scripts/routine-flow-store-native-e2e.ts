import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { RoutineFlowPosition } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { toLink, toRun, toStep } from "../src/backend/routine-flows/routine-flow-store";
import {
  routineFlowLinkNative,
  routineFlowPositionNative,
} from "../src/backend/routine-flows/routine-flow-store-native";

function toPosition(row: DynamicRecord): RoutineFlowPosition {
  const native = routineFlowPositionNative(row);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/routine-flow-store-native-e2e");

function libraryFile():
  | "openbot_routine_flow_store.dll"
  | "libopenbot_routine_flow_store.dylib"
  | "libopenbot_routine_flow_store.so" {
  if (process.platform === "win32") return "openbot_routine_flow_store.dll";
  if (process.platform === "darwin") return "libopenbot_routine_flow_store.dylib";
  return "libopenbot_routine_flow_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function linkRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    link_id: "link-1",
    routine_id: "routine-1",
    from_agent_id: "agent-1",
    to_agent_id: "agent-2",
    instruction: "summarize",
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function stepRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    step_id: "step-1",
    run_id: "run-1",
    agent_id: "agent-1",
    delivery_id: "delivery-1",
    input: "input text",
    output: "output text",
    status: "succeeded",
    error: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T01:00:00.000Z",
    ...overrides,
  };
}

function runRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    run_id: "run-1",
    routine_id: "routine-1",
    agent_id: "agent-1",
    run_kind: "scheduled",
    run_source: "script",
    routine_name: "Daily",
    scheduled_for: "2026-01-01T08:00:00.000Z",
    instruction: "report",
    delivery_id: "delivery-1",
    status: "succeeded",
    error: null,
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => unknown;
}

const CASES: readonly DecodeCase[] = [
  { name: "link-normal", run: () => toLink(linkRow()) },
  {
    name: "link-numeric-and-null-fields",
    run: () => toLink(linkRow({ link_id: 7, instruction: null })),
  },
  { name: "step-normal", run: () => toStep(stepRow()) },
  { name: "step-invalid-status", run: () => toStep(stepRow({ status: "bogus" })) },
  {
    name: "step-nullable-fields",
    run: () => toStep(stepRow({ delivery_id: null, output: null, error: "boom" })),
  },
  { name: "run-scheduled-with-source", run: () => toRun(runRow()) },
  {
    name: "run-manual-invalid-source-omitted",
    run: () => toRun(runRow({ run_kind: "other", run_source: "bogus" })),
  },
  { name: "run-invalid-status", run: () => toRun(runRow({ status: "bogus", run_source: "test" })) },
  { name: "position-normal", run: () => toPosition({ node_key: "agent-1", x: "12", y: 3.5 }) },
  {
    name: "position-missing-x-nan",
    run: () => toPosition({ node_key: "agent-1", y: 2 }),
  },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_ROUTINE_FLOW_STORE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_ROUTINE_FLOW_STORE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_ROUTINE_FLOW_STORE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_ROUTINE_FLOW_STORE_DISABLED;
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
  const configured = process.env.OPENBOT_ROUTINE_FLOW_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `routine flow store library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  const direct = routineFlowLinkNative(linkRow());
  let directPass = direct?.id === "link-1" && direct.toAgentId === "agent-2";
  process.env.OPENBOT_ROUTINE_FLOW_STORE_DISABLED = "1";
  directPass = directPass && routineFlowLinkNative(linkRow()) === undefined;
  delete process.env.OPENBOT_ROUTINE_FLOW_STORE_DISABLED;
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
