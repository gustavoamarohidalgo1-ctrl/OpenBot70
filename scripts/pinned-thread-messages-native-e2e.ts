import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import {
  pinnedThreadMessageCount,
  pinnedThreadMessages,
  pinThreadMessage,
  threadMessagePinner,
  unpinThreadMessage,
} from "../src/backend/database/pinned-thread-messages";
import {
  callNative,
  type PinnedRowTail,
  pinColumnsNative,
  pinnedRowHeadNative,
  pinnerNative,
} from "../src/backend/database/pinned-thread-messages-native";
import { isOptionalScalar } from "../src/backend/native-guards";
import { OpenBotDatabase } from "../src/backend/openbot-database";

function pinnedRowTailNative(row: DynamicRecord): PinnedRowTail | undefined {
  const fields = [row.pinned_at, row.pinned_by_kind, row.pinned_by_id, row.pinned_by_name];
  if (!fields.every(isOptionalScalar)) return undefined;
  return callNative.decode("pinnedRowTailNative", {
    op: "pinnedRowTail",
    pinnedAt: row.pinned_at ?? null,
    kind: row.pinned_by_kind ?? null,
    byId: row.pinned_by_id ?? null,
    byName: row.pinned_by_name ?? null,
  });
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "pinned-thread-messages-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const headCases: Array<{ name: string; row: DynamicRecord; expected: unknown }> = [
  {
    name: "valid",
    row: { thread_id: "t1", message_json: "{}" },
    expected: { kind: "ok", threadId: "t1", messageJson: "{}" },
  },
  {
    name: "thread-number",
    row: { thread_id: 1, message_json: "{}" },
    expected: { kind: "badColumn", column: "thread_id" },
  },
  {
    name: "thread-before-message",
    row: { thread_id: null, message_json: 2 },
    expected: { kind: "badColumn", column: "thread_id" },
  },
  {
    name: "message-missing",
    row: { thread_id: "t1" },
    expected: { kind: "badColumn", column: "message_json" },
  },
];

for (const entry of headCases) {
  const native = pinnedRowHeadNative(entry.row);
  record(`head:${entry.name}`, same(native, entry.expected), native !== undefined);
}

const tailCases: Array<{ name: string; row: DynamicRecord; expected: unknown }> = [
  {
    name: "agent",
    row: { pinned_at: "2026-01-01", pinned_by_kind: "agent", pinned_by_id: "agent-1", pinned_by_name: null },
    expected: { kind: "ok", pinnedAt: "2026-01-01", pinner: { kind: "agent", agentId: "agent-1" } },
  },
  {
    name: "person-sender",
    row: { pinned_at: "2026-01-01", pinned_by_kind: "person", pinned_by_id: "u1", pinned_by_name: "Ann" },
    expected: {
      kind: "ok",
      pinnedAt: "2026-01-01",
      pinner: { kind: "person", sender: { id: "u1", name: "Ann" } },
    },
  },
  {
    name: "person-no-name",
    row: { pinned_at: "2026-01-01", pinned_by_kind: "person", pinned_by_id: "u1", pinned_by_name: null },
    expected: { kind: "ok", pinnedAt: "2026-01-01", pinner: { kind: "person", sender: null } },
  },
  {
    name: "person-empty-name",
    row: { pinned_at: "2026-01-01", pinned_by_kind: "person", pinned_by_id: "u1", pinned_by_name: "" },
    expected: {
      kind: "ok",
      pinnedAt: "2026-01-01",
      pinner: { kind: "person", sender: { id: "u1", name: "" } },
    },
  },
  {
    name: "agent-empty-id",
    row: { pinned_at: "2026-01-01", pinned_by_kind: "agent", pinned_by_id: "", pinned_by_name: "Ann" },
    expected: { kind: "ok", pinnedAt: "2026-01-01", pinner: { kind: "person", sender: null } },
  },
  {
    name: "agent-numeric-id",
    row: { pinned_at: "2026-01-01", pinned_by_kind: "agent", pinned_by_id: 7, pinned_by_name: "Ann" },
    expected: { kind: "ok", pinnedAt: "2026-01-01", pinner: { kind: "person", sender: null } },
  },
  {
    name: "pinned-at-number",
    row: { pinned_at: 5, pinned_by_kind: "agent", pinned_by_id: "a" },
    expected: { kind: "badColumn", column: "pinned_at" },
  },
  {
    name: "kind-number",
    row: { pinned_at: "2026-01-01", pinned_by_kind: 3, pinned_by_id: "a" },
    expected: { kind: "badColumn", column: "pinned_by_kind" },
  },
  {
    name: "pinned-at-before-kind",
    row: { pinned_at: null, pinned_by_kind: 3 },
    expected: { kind: "badColumn", column: "pinned_at" },
  },
];

for (const entry of tailCases) {
  const native = pinnedRowTailNative(entry.row);
  record(`tail:${entry.name}`, same(native, entry.expected), native !== undefined);
}

const pinnerBad = pinnerNative({ pinned_by_kind: 3, pinned_by_id: "a", pinned_by_name: null });
record("pinner:bad-kind", same(pinnerBad, { kind: "badColumn", column: "pinned_by_kind" }), pinnerBad !== undefined);
const pinnerAgent = pinnerNative({ pinned_by_kind: "agent", pinned_by_id: "a1", pinned_by_name: null });
record(
  "pinner:agent",
  same(pinnerAgent, { kind: "ok", pinner: { kind: "agent", agentId: "a1" } }),
  pinnerAgent !== undefined,
);

const columnsAgent = pinColumnsNative({ kind: "agent", agentId: "a1" });
record("columns:agent", same(columnsAgent, { id: "a1", name: null }), columnsAgent !== undefined);
const columnsPerson = pinColumnsNative({ kind: "person", sender: { id: "u1", name: "Ann" } });
record("columns:person", same(columnsPerson, { id: "u1", name: "Ann" }), columnsPerson !== undefined);
const columnsNone = pinColumnsNative({ kind: "person", sender: null });
record("columns:person-none", same(columnsNone, { id: null, name: null }), columnsNone !== undefined);

const root = await mkdtemp(join(tmpdir(), "openbot-pinned-messages-native-"));
const database = new OpenBotDatabase(root);
await Effect.runPromise(Effect.result(database.initialize()).pipe(Effect.asVoid));
const db = database.connection;
db.prepare(
  "INSERT INTO projection_threads (thread_id, agent_id, title, created_at, updated_at, last_event_sequence) VALUES (?, ?, ?, ?, ?, ?)",
).run("t1", "agent-1", "Thread", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z", 1);
const messageJson = JSON.stringify({
  id: "m1",
  author: "user",
  text: "pinned text",
  status: "completed",
  createdAt: "2026-01-01T00:00:00.000Z",
});
db.prepare(
  `INSERT INTO projection_thread_messages
     (thread_id, message_id, turn_id, author, status, item_type, created_at, ordinal, message_json, last_event_sequence)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
).run("t1", "m1", "turn-1", "user", "completed", null, "2026-01-01T00:00:00.000Z", 0, messageJson, 1);
pinThreadMessage(db, "t1", "m1", "2026-01-02T00:00:00.000Z", { kind: "agent", agentId: "agent-1" });

interface WiredOutcome {
  list: unknown[];
  count: number;
  pinner: unknown;
  emptyList: unknown[];
  missingPinner: unknown;
}

function wiredRun(disabled: boolean): WiredOutcome {
  if (disabled) process.env.OPENBOT_PINNED_THREAD_MESSAGES_DISABLED = "1";
  else delete process.env.OPENBOT_PINNED_THREAD_MESSAGES_DISABLED;
  return {
    list: pinnedThreadMessages(db, ["t1"], 10),
    count: pinnedThreadMessageCount(db, "t1"),
    pinner: threadMessagePinner(db, "t1", "m1"),
    emptyList: pinnedThreadMessages(db, [], 10),
    missingPinner: threadMessagePinner(db, "t1", "nope"),
  };
}

const wiredExpected = wiredRun(true);
const wiredActual = wiredRun(false);
record("wired:pins", same(wiredActual, wiredExpected) && wiredActual.count === 1, true);
unpinThreadMessage(db, "t1", "m1");
record("wired:unpin", pinnedThreadMessageCount(db, "t1") === 0, true);
database.close();

const nonascii = pinnedRowTailNative({
  pinned_at: "2026-01-01",
  pinned_by_kind: "person",
  pinned_by_id: "u1",
  pinned_by_name: "Ann Ø",
});
record("tail:nonascii-fallback", nonascii === undefined, false);

process.env.OPENBOT_PINNED_THREAD_MESSAGES_DISABLED = "1";
const disabledHead = pinnedRowHeadNative({ thread_id: "t1", message_json: "{}" });
const disabledPinner = pinnerNative({ pinned_by_kind: "agent", pinned_by_id: "a" });
delete process.env.OPENBOT_PINNED_THREAD_MESSAGES_DISABLED;
record("disabled:facade-fallback", disabledHead === undefined && disabledPinner === undefined, false);

const failed = results.filter((entry) => !entry.pass);
const report = {
  total: results.length,
  failed: failed.length,
  nativeUsed: results.filter((entry) => entry.nativeUsed).length,
  cases: results,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(
  `${JSON.stringify({ total: report.total, failed: report.failed, nativeUsed: report.nativeUsed }, null, 2)}\n`,
);
if (report.failed > 0) {
  throw new Error(`${report.failed} pinned thread message case(s) differ. See ${join(outDir, "report.json")}`);
}
