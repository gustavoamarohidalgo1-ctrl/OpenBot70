import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AgentWait } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { toWait } from "../src/backend/agent-waits/agent-wait-store";
import { agentWaitNative } from "../src/backend/agent-waits/agent-wait-store-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-wait-store-native-e2e");

function libraryFile():
  | "openbot_agent_wait_store.dll"
  | "libopenbot_agent_wait_store.dylib"
  | "libopenbot_agent_wait_store.so" {
  if (process.platform === "win32") return "openbot_agent_wait_store.dll";
  if (process.platform === "darwin") return "libopenbot_agent_wait_store.dylib";
  return "libopenbot_agent_wait_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function waitRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    wait_id: "wait-1",
    agent_id: "agent-1",
    note: "waiting for reply",
    request_delivery_id: "delivery-1",
    request_text: "please check",
    routine_id: null,
    created_at: "2026-01-01T00:00:00.000Z",
    woken_at: null,
    wake_delivery_id: null,
    ...overrides,
  };
}

type Outcome = { readonly value: AgentWait } | { readonly error: string };

function outcome(run: () => AgentWait): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

const CASES: readonly DecodeCase[] = [
  { name: "waiting-normal", run: () => outcome(() => toWait(waitRow())) },
  {
    name: "woken-normal",
    run: () =>
      outcome(() =>
        toWait(
          waitRow({
            routine_id: "routine-1",
            woken_at: "2026-01-01T01:00:00.000Z",
            wake_delivery_id: "delivery-2",
          }),
        ),
      ),
  },
  {
    name: "missing-note-throws",
    run: () => {
      const { note: _note, ...row } = waitRow();
      return outcome(() => toWait(row));
    },
  },
  {
    name: "numeric-note-throws",
    run: () => outcome(() => toWait(waitRow({ note: 5 }))),
  },
  {
    name: "numeric-optional-throws",
    run: () => outcome(() => toWait(waitRow({ routine_id: 7 }))),
  },
  {
    name: "absent-optional-throws",
    run: () => {
      const { routine_id: _routineId, ...row } = waitRow();
      return outcome(() => toWait(row));
    },
  },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_AGENT_WAIT_STORE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_AGENT_WAIT_STORE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_AGENT_WAIT_STORE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_AGENT_WAIT_STORE_DISABLED;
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
  const configured = process.env.OPENBOT_AGENT_WAIT_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `agent wait store library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  const direct = agentWaitNative(waitRow());
  let directPass = direct?.id === "wait-1" && direct.routineId === null && direct.wokenAt === null;
  directPass = directPass && agentWaitNative(waitRow({ note: 5 })) === undefined;
  process.env.OPENBOT_AGENT_WAIT_STORE_DISABLED = "1";
  directPass = directPass && agentWaitNative(waitRow()) === undefined;
  delete process.env.OPENBOT_AGENT_WAIT_STORE_DISABLED;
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
