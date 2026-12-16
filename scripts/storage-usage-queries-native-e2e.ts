import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { storagePlacementPage, storageThreadSize, storageThreads } from "../src/backend/database/storage-usage-queries";
import {
  type StoragePlacementRowValues,
  storagePlacementPageNative,
  storageThreadRowNative,
  storageThreadSizeNative,
  storageThreadsSqlNative,
} from "../src/backend/database/storage-usage-queries-native";
import { OpenBotDatabase } from "../src/backend/openbot-database";

const outDir = join(import.meta.dir, "..", ".openbot-build", "storage-usage-queries-native-e2e");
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

const threadCases: Array<{ name: string; row: DynamicRecord; expected: unknown }> = [
  {
    name: "valid",
    row: { thread_id: "t1", agent_id: "a1", title: "Chat" },
    expected: { kind: "ok", thread: { threadId: "t1", agentId: "a1", title: "Chat" } },
  },
  {
    name: "thread-number",
    row: { thread_id: 1, agent_id: "a1", title: "Chat" },
    expected: { kind: "badColumn", column: "thread_id" },
  },
  {
    name: "agent-missing",
    row: { thread_id: "t1", title: "Chat" },
    expected: { kind: "badColumn", column: "agent_id" },
  },
  {
    name: "title-null",
    row: { thread_id: "t1", agent_id: "a1", title: null },
    expected: { kind: "badColumn", column: "title" },
  },
  {
    name: "thread-before-agent",
    row: { thread_id: null, agent_id: 2, title: 3 },
    expected: { kind: "badColumn", column: "thread_id" },
  },
];

for (const entry of threadCases) {
  const native = storageThreadRowNative(entry.row);
  record(`thread:${entry.name}`, same(native, entry.expected), native !== undefined);
}

const sizeCases: Array<{ name: string; row: DynamicRecord; expected: unknown }> = [
  {
    name: "valid",
    row: { message_count: 3, bytes: 120 },
    expected: { kind: "ok", size: { messageCount: 3, bytes: 120 } },
  },
  {
    name: "count-string",
    row: { message_count: "3", bytes: 120 },
    expected: { kind: "badColumn", column: "message_count" },
  },
  {
    name: "bytes-null",
    row: { message_count: 3, bytes: null },
    expected: { kind: "badColumn", column: "bytes" },
  },
];

for (const entry of sizeCases) {
  const native = storageThreadSizeNative(entry.row);
  record(`size:${entry.name}`, same(native, entry.expected), native !== undefined);
}

function pageRow(
  attachmentId: unknown,
  ownerId: unknown,
  createdAt: unknown = "2026-01-01T00:00:00.000Z",
): StoragePlacementRowValues {
  return { attachmentId, ownerId, createdAt };
}

const pageCases: Array<{
  name: string;
  rows: StoragePlacementRowValues[];
  limit: number;
  expected: unknown;
}> = [
  {
    name: "valid-full-page",
    rows: [pageRow("t1:m1:att1", "t1:m1"), pageRow("t1:m2:att2", "t1:m2")],
    limit: 2,
    expected: {
      kind: "ok",
      placements: [
        { attachmentId: "att1", threadId: "t1", messageId: "m1", createdAt: "2026-01-01T00:00:00.000Z" },
        { attachmentId: "att2", threadId: "t1", messageId: "m2", createdAt: "2026-01-01T00:00:00.000Z" },
      ],
      nextId: "t1:m2:att2",
    },
  },
  {
    name: "partial-page-null-next",
    rows: [pageRow("t1:m1:att1", "t1:m1")],
    limit: 5,
    expected: {
      kind: "ok",
      placements: [{ attachmentId: "att1", threadId: "t1", messageId: "m1", createdAt: "2026-01-01T00:00:00.000Z" }],
      nextId: null,
    },
  },
  {
    name: "empty-page",
    rows: [],
    limit: 5,
    expected: { kind: "ok", placements: [], nextId: null },
  },
  {
    name: "skips-invalid-owners",
    rows: [
      pageRow("nocolon", "nocolonatt"),
      pageRow(":m1:att", ":m1"),
      pageRow("other:m1:att", "t1:m1"),
      pageRow("t1:m1:", "t1:m1"),
      pageRow("t1::att", "t1:"),
      pageRow("t1:m9:att9", "t1:m9"),
    ],
    limit: 10,
    expected: {
      kind: "ok",
      placements: [{ attachmentId: "att9", threadId: "t1", messageId: "m9", createdAt: "2026-01-01T00:00:00.000Z" }],
      nextId: null,
    },
  },
  {
    name: "skipped-row-bad-created-ignored",
    rows: [pageRow("other:m1:att", "t1:m1", 42), pageRow("t1:m1:att1", "t1:m1")],
    limit: 5,
    expected: {
      kind: "ok",
      placements: [{ attachmentId: "att1", threadId: "t1", messageId: "m1", createdAt: "2026-01-01T00:00:00.000Z" }],
      nextId: null,
    },
  },
  {
    name: "next-from-skipped-last",
    rows: [pageRow("t1:m1:att1", "t1:m1"), pageRow("zz:last", "t1:m1")],
    limit: 2,
    expected: {
      kind: "ok",
      placements: [{ attachmentId: "att1", threadId: "t1", messageId: "m1", createdAt: "2026-01-01T00:00:00.000Z" }],
      nextId: "zz:last",
    },
  },
  {
    name: "bad-attachment-id",
    rows: [pageRow(7, "t1:m1")],
    limit: 5,
    expected: { kind: "badColumn", column: "attachment_id" },
  },
  {
    name: "bad-owner-id",
    rows: [pageRow("t1:m1:att1", 9)],
    limit: 5,
    expected: { kind: "badColumn", column: "owner_id" },
  },
  {
    name: "bad-created-at-accepted",
    rows: [pageRow("t1:m1:att1", "t1:m1", 42)],
    limit: 5,
    expected: { kind: "badColumn", column: "created_at" },
  },
  {
    name: "message-id-with-colon",
    rows: [pageRow("t1:m:1:att1", "t1:m:1")],
    limit: 5,
    expected: {
      kind: "ok",
      placements: [{ attachmentId: "att1", threadId: "t1", messageId: "m:1", createdAt: "2026-01-01T00:00:00.000Z" }],
      nextId: null,
    },
  },
];

for (const entry of pageCases) {
  const native = storagePlacementPageNative(entry.rows, entry.limit);
  record(`page:${entry.name}`, same(native, entry.expected), native !== undefined);
}

const root = await mkdtemp(join(tmpdir(), "openbot-storage-usage-native-"));
const database = new OpenBotDatabase(root);
await Effect.runPromise(Effect.result(database.initialize()).pipe(Effect.asVoid));
const db = database.connection;
db.prepare(
  "INSERT INTO projection_threads (thread_id, agent_id, title, created_at, updated_at, last_event_sequence) VALUES (?, ?, ?, ?, ?, ?)",
).run("t1", "agent-1", "Chat One", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z", 1);
db.prepare(
  "INSERT INTO projection_threads (thread_id, agent_id, title, created_at, updated_at, last_event_sequence) VALUES (?, ?, ?, ?, ?, ?)",
).run("t2", "agent-2", "Chat Two", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z", 1);
db.prepare(
  `INSERT INTO projection_thread_messages
     (thread_id, message_id, turn_id, author, status, item_type, created_at, ordinal, message_json, last_event_sequence)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
).run(
  "t1",
  "m1",
  "turn-1",
  "user",
  "completed",
  null,
  "2026-01-01T00:00:00.000Z",
  0,
  JSON.stringify({ id: "m1", text: "hello" }),
  1,
);
db.prepare(
  `INSERT INTO projection_attachments
     (attachment_id, owner_kind, owner_id, name, path, metadata_json, created_at, last_event_sequence)
   VALUES (?, 'thread-message', ?, ?, ?, ?, ?, ?)`,
).run("t1:m1:att1", "t1:m1", "att.txt", "att.txt", "{}", "2026-01-01T00:00:00.000Z", 1);
db.prepare(
  `INSERT INTO projection_attachments
     (attachment_id, owner_kind, owner_id, name, path, metadata_json, created_at, last_event_sequence)
   VALUES (?, 'thread-message', ?, ?, ?, ?, ?, ?)`,
).run("badrow", "t1:m1", "bad.txt", "bad.txt", "{}", "2026-01-01T00:00:00.000Z", 1);

interface WiredOutcome {
  threads: unknown;
  agentThreads: unknown;
  size: unknown;
  missingSize: unknown;
  page: unknown;
  pageAfter: unknown;
}

function wiredRun(disabled: boolean): WiredOutcome {
  if (disabled) process.env.OPENBOT_STORAGE_USAGE_QUERIES_DISABLED = "1";
  else delete process.env.OPENBOT_STORAGE_USAGE_QUERIES_DISABLED;
  return {
    threads: storageThreads(db),
    agentThreads: storageThreads(db, "agent-2"),
    size: storageThreadSize(db, "t1"),
    missingSize: storageThreadSize(db, "nope"),
    page: storagePlacementPage(db, "", 10),
    pageAfter: storagePlacementPage(db, "t1:m1:att1", 10),
  };
}

const wiredExpected = wiredRun(true);
const wiredActual = wiredRun(false);
record(
  "wired:storage-queries",
  same(wiredActual, wiredExpected) &&
    same(wiredActual.page, {
      placements: [{ attachmentId: "att1", threadId: "t1", messageId: "m1", createdAt: "2026-01-01T00:00:00.000Z" }],
      nextId: null,
    }),
  true,
);
database.close();

const nonascii = storageThreadRowNative({ thread_id: "t1", agent_id: "a1", title: "Café" });
record("thread:nonascii-fallback", nonascii === undefined, false);

process.env.OPENBOT_STORAGE_USAGE_QUERIES_DISABLED = "1";
const disabledThread = storageThreadRowNative({ thread_id: "t1", agent_id: "a1", title: "Chat" });
const disabledPage = storagePlacementPageNative([pageRow("t1:m1:att1", "t1:m1")], 5);
delete process.env.OPENBOT_STORAGE_USAGE_QUERIES_DISABLED;
record("disabled:facade-fallback", disabledThread === undefined && disabledPage === undefined, false);

results.push({
  name: "threads-sql",
  pass:
    storageThreadsSqlNative(true) ===
      "SELECT thread_id, agent_id, title FROM projection_threads\n     WHERE thread_id NOT IN (SELECT thread_id FROM projection_channel_contexts) AND agent_id = ?\n     ORDER BY thread_id" &&
    storageThreadsSqlNative(false) ===
      "SELECT thread_id, agent_id, title FROM projection_threads\n     WHERE thread_id NOT IN (SELECT thread_id FROM projection_channel_contexts) \n     ORDER BY thread_id",
  nativeUsed: true,
});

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
  throw new Error(`${report.failed} storage usage case(s) differ. See ${join(outDir, "report.json")}`);
}
