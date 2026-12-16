import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { READ_EXCLUDED_ITEM_TYPE_PREFIXES } from "@openbot/contracts/conversation-read";
import type { ConversationMessage, ConversationSnapshot } from "@openbot/contracts/ipc";
import { stateFromSnapshotNative } from "../src/backend/conversation-read-state-native";
import {
  messageOrderKeyFromRow,
  migrationCursorFromRow,
  stateFromSnapshot,
  storedCursorFromRow,
} from "../src/backend/conversation-read-store";

const OUT = resolve(import.meta.dirname, "../.openbot-build/conversation-read-state-native-e2e");

function libraryFile():
  | "openbot_conversation_read_state.dll"
  | "libopenbot_conversation_read_state.dylib"
  | "libopenbot_conversation_read_state.so" {
  if (process.platform === "win32") return "openbot_conversation_read_state.dll";
  if (process.platform === "darwin") return "libopenbot_conversation_read_state.dylib";
  return "libopenbot_conversation_read_state.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function message(overrides: Partial<ConversationMessage>): ConversationMessage {
  return {
    id: "msg-1",
    author: "assistant",
    text: "hello",
    createdAt: "2026-01-01T00:00:00.000Z",
    status: "completed",
    ...overrides,
  };
}

function snapshotOf(messages: ConversationMessage[]): ConversationSnapshot {
  return { agentId: "agent-1", threadId: "thread-1", activeTurnId: null, revision: 1, messages };
}

interface StateCase {
  readonly name: string;
  readonly run: () => unknown;
}

const CASES: readonly StateCase[] = [
  {
    name: "through-null-counts-all-non-user",
    run: () =>
      stateFromSnapshot(
        snapshotOf([
          message({ id: "m1", author: "user" }),
          message({ id: "m2" }),
          message({ id: "m3", author: "agent" }),
        ]),
        null,
      ),
  },
  {
    name: "through-middle",
    run: () =>
      stateFromSnapshot(snapshotOf([message({ id: "m1" }), message({ id: "m2" }), message({ id: "m3" })]), "m2"),
  },
  {
    name: "through-missing-counts-all",
    run: () => stateFromSnapshot(snapshotOf([message({ id: "m1" }), message({ id: "m2" })]), "missing"),
  },
  {
    name: "through-empty-string-counts-all",
    run: () => stateFromSnapshot(snapshotOf([message({ id: "m1" })]), ""),
  },
  {
    name: "through-last-zero-unread",
    run: () => stateFromSnapshot(snapshotOf([message({ id: "m1" }), message({ id: "m2" })]), "m2"),
  },
  {
    name: "excluded-exact-types",
    run: () =>
      stateFromSnapshot(
        snapshotOf([
          message({ id: "m1", itemType: "commentary" }),
          message({ id: "m2", itemType: "agent_attachment" }),
          message({ id: "m3", itemType: "routine_quiet_answer" }),
          message({ id: "m4" }),
        ]),
        null,
      ),
  },
  {
    name: "excluded-prefix-types",
    run: () =>
      stateFromSnapshot(
        snapshotOf([
          message({ id: "m1", itemType: `${READ_EXCLUDED_ITEM_TYPE_PREFIXES[0]}extra` }),
          message({ id: "m2" }),
        ]),
        null,
      ),
  },
  {
    name: "user-messages-never-count",
    run: () =>
      stateFromSnapshot(
        snapshotOf([message({ id: "m1", author: "user" }), message({ id: "m2", author: "user" })]),
        null,
      ),
  },
  {
    name: "through-excluded-still-advances",
    run: () =>
      stateFromSnapshot(
        snapshotOf([
          message({ id: "m1", itemType: "commentary" }),
          message({ id: "m2", author: "user" }),
          message({ id: "m3" }),
        ]),
        "m1",
      ),
  },
];

function compare(entry: StateCase): void {
  process.env.OPENBOT_CONVERSATION_READ_STATE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_CONVERSATION_READ_STATE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_CONVERSATION_READ_STATE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_CONVERSATION_READ_STATE_DISABLED;
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

type CursorValue = string | null | undefined | [string, number, string, number, string, number, string];
type CursorOutcome = { readonly value: CursorValue } | { readonly error: string };

function attempt(run: () => CursorValue): CursorOutcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

interface DecoderCase {
  readonly name: string;
  readonly run: () => CursorOutcome;
}

const DECODER_CASES: readonly DecoderCase[] = [
  { name: "stored-missing-row", run: () => attempt(() => storedCursorFromRow(undefined)) },
  { name: "stored-value", run: () => attempt(() => storedCursorFromRow({ through_message_id: "m1" })) },
  { name: "stored-null", run: () => attempt(() => storedCursorFromRow({ through_message_id: null })) },
  {
    name: "stored-numeric-throws",
    run: () => attempt(() => storedCursorFromRow({ through_message_id: 5 })),
  },
  {
    name: "stored-nonrecord-throws",
    run: () => attempt(() => storedCursorFromRow("row")),
  },
  {
    name: "stored-absent-key-throws",
    run: () => attempt(() => storedCursorFromRow({})),
  },
  { name: "migration-missing-row", run: () => attempt(() => migrationCursorFromRow(undefined)) },
  { name: "migration-value", run: () => attempt(() => migrationCursorFromRow({ through_message_id: "m1" })) },
  { name: "migration-null", run: () => attempt(() => migrationCursorFromRow({ through_message_id: null })) },
  {
    name: "migration-numeric-throws",
    run: () => attempt(() => migrationCursorFromRow({ through_message_id: 5 })),
  },
  {
    name: "migration-nonrecord-throws",
    run: () => attempt(() => migrationCursorFromRow("row")),
  },
  { name: "orderkey-missing-row", run: () => attempt(() => messageOrderKeyFromRow(undefined)) },
  {
    name: "orderkey-valid",
    run: () =>
      attempt(() =>
        messageOrderKeyFromRow({
          group_start: "2026-01-01T00:00:00.000Z",
          group_first: 1,
          group_id: "g1",
          turn_rank: 2,
          created_at: "2026-01-01T01:00:00.000Z",
          ordinal: 3,
          message_id: "m1",
        }),
      ),
  },
  {
    name: "orderkey-missing-ordinal-throws",
    run: () =>
      attempt(() =>
        messageOrderKeyFromRow({
          group_start: "2026-01-01T00:00:00.000Z",
          group_first: 1,
          group_id: "g1",
          turn_rank: 2,
          created_at: "2026-01-01T01:00:00.000Z",
          message_id: "m1",
        }),
      ),
  },
  {
    name: "orderkey-string-number-throws",
    run: () =>
      attempt(() =>
        messageOrderKeyFromRow({
          group_start: "2026-01-01T00:00:00.000Z",
          group_first: "1",
          group_id: "g1",
          turn_rank: 2,
          created_at: "2026-01-01T01:00:00.000Z",
          ordinal: 3,
          message_id: "m1",
        }),
      ),
  },
];

function compareDecoder(entry: DecoderCase): void {
  process.env.OPENBOT_CONVERSATION_READ_STATE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_CONVERSATION_READ_STATE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_CONVERSATION_READ_STATE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_CONVERSATION_READ_STATE_DISABLED;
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
  const configured = process.env.OPENBOT_CONVERSATION_READ_STATE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `conversation read state library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);
  for (const entry of DECODER_CASES) compareDecoder(entry);

  const direct = stateFromSnapshotNative(snapshotOf([message({ id: "m1" }), message({ id: "m2" })]), "m1");
  let directPass =
    direct?.unreadCount === 1 && direct.firstUnreadMessageId === "m2" && direct.throughMessageId === "m1";
  process.env.OPENBOT_CONVERSATION_READ_STATE_DISABLED = "1";
  directPass = directPass && stateFromSnapshotNative(snapshotOf([message({ id: "m1" })]), null) === undefined;
  delete process.env.OPENBOT_CONVERSATION_READ_STATE_DISABLED;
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
