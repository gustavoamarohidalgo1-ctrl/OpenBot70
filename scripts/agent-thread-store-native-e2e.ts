import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { type AgentThreadRecord, decodeThread } from "../src/backend/agent-threads/agent-thread-store";
import { agentThreadNative } from "../src/backend/agent-threads/agent-thread-store-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-thread-store-native-e2e");

function libraryFile():
  | "openbot_agent_thread_store.dll"
  | "libopenbot_agent_thread_store.dylib"
  | "libopenbot_agent_thread_store.so" {
  if (process.platform === "win32") return "openbot_agent_thread_store.dll";
  if (process.platform === "darwin") return "libopenbot_agent_thread_store.dylib";
  return "libopenbot_agent_thread_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Outcome = { readonly value: AgentThreadRecord } | { readonly error: string };

function outcome(run: () => AgentThreadRecord): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function threadRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    task_id: "task-1",
    agent_id: "agent-1",
    thread_id: "thread-1",
    origin: "user",
    title: "Chat",
    title_source: "auto",
    outcome: null,
    error: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T01:00:00.000Z",
    archived_at: null,
    branch_source_thread_id: null,
    branch_source_message_id: null,
    branch_through_message_id: null,
    routine_id: null,
    ...overrides,
  };
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

const CASES: readonly DecodeCase[] = [
  { name: "thread-normal", run: () => outcome(() => decodeThread(threadRow())) },
  {
    name: "thread-branch-outcome-routine",
    run: () =>
      outcome(() =>
        decodeThread(
          threadRow({
            origin: "agent",
            title_source: "user",
            outcome: "completed",
            error: "boom",
            archived_at: "2026-01-02T00:00:00.000Z",
            branch_source_thread_id: "thread-0",
            branch_source_message_id: "message-0",
            branch_through_message_id: "message-9",
            routine_id: "routine-1",
          }),
        ),
      ),
  },
  {
    name: "thread-incomplete-branch-throws",
    run: () => outcome(() => decodeThread(threadRow({ branch_source_thread_id: "thread-0" }))),
  },
  {
    name: "thread-invalid-origin-throws",
    run: () => outcome(() => decodeThread(threadRow({ origin: "bogus" }))),
  },
  {
    name: "thread-invalid-title-source-throws",
    run: () => outcome(() => decodeThread(threadRow({ title_source: "bogus" }))),
  },
  {
    name: "thread-invalid-outcome-throws",
    run: () => outcome(() => decodeThread(threadRow({ outcome: "bogus" }))),
  },
  {
    name: "thread-missing-title-throws",
    run: () => {
      const { title: _title, ...row } = threadRow();
      return outcome(() => decodeThread(row));
    },
  },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_AGENT_THREAD_STORE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_AGENT_THREAD_STORE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_AGENT_THREAD_STORE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_AGENT_THREAD_STORE_DISABLED;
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
  const configured = process.env.OPENBOT_AGENT_THREAD_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `agent thread store library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  let directPass = agentThreadNative(threadRow())?.taskId === "task-1";
  process.env.OPENBOT_AGENT_THREAD_STORE_DISABLED = "1";
  directPass = directPass && agentThreadNative(threadRow()) === undefined;
  delete process.env.OPENBOT_AGENT_THREAD_STORE_DISABLED;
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
