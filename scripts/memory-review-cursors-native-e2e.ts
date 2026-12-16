import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { conversationKey, MemoryReviewCursors } from "../src/backend/agent/memory-review-cursors";
import {
  conversationKeyNative,
  type MemoryReviewCursor,
  memoryCursorForgetNative,
  memoryCursorGetNative,
  memoryCursorSetDecisionNative,
  memoryCursorsDedupeNative,
} from "../src/backend/agent/memory-review-cursors-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "memory-review-cursors-native-e2e");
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

const keyNull = conversationKeyNative("agent-1", null);
record("key:null-thread", keyNull === "agent-1", keyNull !== undefined);
const keyThread = conversationKeyNative("agent-1", "thread-9");
record("key:thread", keyThread === "agent-1\u0000thread-9", keyThread !== undefined);
record("key:wired-agrees", conversationKey("agent-1", "thread-9") === keyThread, keyThread !== undefined);

const entries: MemoryReviewCursor[] = [
  { agentId: "agent-1", threadId: null, cursor: "c1" },
  { agentId: "agent-1", threadId: "t1", cursor: "c2" },
  { agentId: "agent-2", threadId: null, cursor: "c3" },
];

const getCases: Array<{ agentId: string; threadId: string | null; expected: string | null }> = [
  { agentId: "agent-1", threadId: null, expected: "c1" },
  { agentId: "agent-1", threadId: "t1", expected: "c2" },
  { agentId: "agent-1", threadId: "t2", expected: null },
  { agentId: "agent-2", threadId: null, expected: "c3" },
  { agentId: "agent-9", threadId: null, expected: null },
];

for (const entry of getCases) {
  const native = memoryCursorGetNative(entries, entry.agentId, entry.threadId);
  record(`get:${entry.agentId}:${entry.threadId ?? "null"}`, native === entry.expected, native !== undefined);
}

const setCases: Array<{
  name: string;
  agentId: string;
  threadId: string | null;
  cursor: string | null;
  expected: string;
}> = [
  { name: "noop-same", agentId: "agent-1", threadId: null, cursor: "c1", expected: "noop" },
  { name: "delete-existing", agentId: "agent-1", threadId: null, cursor: null, expected: "delete" },
  { name: "noop-missing-null", agentId: "agent-9", threadId: null, cursor: null, expected: "noop" },
  { name: "set-new", agentId: "agent-9", threadId: null, cursor: "c9", expected: "set" },
  { name: "set-change", agentId: "agent-1", threadId: "t1", cursor: "c2b", expected: "set" },
  { name: "set-thread-missing", agentId: "agent-1", threadId: "t2", cursor: "cx", expected: "set" },
];

for (const entry of setCases) {
  const native = memoryCursorSetDecisionNative(entries, entry.agentId, entry.threadId, entry.cursor);
  const expectedKey = entry.threadId === null ? entry.agentId : `${entry.agentId}\u0000${entry.threadId}`;
  record(`set:${entry.name}`, native?.action === entry.expected && native?.key === expectedKey, native !== undefined);
}

const forgetOne = memoryCursorForgetNative(entries, "agent-1");
record(
  "forget:agent-1",
  forgetOne?.changed === true && same(forgetOne.keys, ["agent-1", "agent-1\u0000t1"]),
  forgetOne !== undefined,
);
const forgetNone = memoryCursorForgetNative(entries, "agent-9");
record("forget:missing", forgetNone?.changed === false && same(forgetNone.keys, []), forgetNone !== undefined);

const deduped = memoryCursorsDedupeNative([
  { agentId: "a1", threadId: null, cursor: "first" },
  { agentId: "a2", threadId: null, cursor: "other" },
  { agentId: "a1", threadId: null, cursor: "second" },
  { agentId: "a1", threadId: "t1", cursor: "thread" },
  { agentId: "a2", threadId: null, cursor: "other2" },
]);
record(
  "dedupe:order-and-last-value",
  same(deduped, [
    { agentId: "a1", threadId: null, cursor: "second" },
    { agentId: "a2", threadId: null, cursor: "other2" },
    { agentId: "a1", threadId: "t1", cursor: "thread" },
  ]),
  deduped !== undefined,
);

interface WiredOutcome {
  gets: Array<string | null>;
  afterDelete: string | null;
  afterForget: Array<string | null>;
  fileCursors: MemoryReviewCursor[];
}

async function wiredRun(disabled: boolean): Promise<WiredOutcome> {
  if (disabled) process.env.OPENBOT_MEMORY_REVIEW_CURSORS_DISABLED = "1";
  else delete process.env.OPENBOT_MEMORY_REVIEW_CURSORS_DISABLED;
  const root = await mkdtemp(join(tmpdir(), "openbot-memory-review-cursors-"));
  const path = join(root, "cursors.json");
  const store = new MemoryReviewCursors(path);
  await Effect.runPromise(store.set("agent-1", null, "c1"));
  await Effect.runPromise(store.set("agent-1", "t1", "c2"));
  await Effect.runPromise(store.set("agent-2", null, "c3"));
  await Effect.runPromise(store.set("agent-1", null, "c1"));
  const gets = [
    store.get("agent-1", null),
    store.get("agent-1", "t1"),
    store.get("agent-2", null),
    store.get("agent-9", null),
  ];
  await Effect.runPromise(store.set("agent-1", null, null));
  const afterDelete = store.get("agent-1", null);
  await Effect.runPromise(store.forgetAgent("agent-9"));
  await Effect.runPromise(store.forgetAgent("agent-1"));
  const afterForget = [store.get("agent-1", "t1"), store.get("agent-2", null)];
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (!isDynamicRecord(parsed) || !Array.isArray(parsed.cursors)) throw new Error("Stored cursors file is invalid.");
  const fileCursors: MemoryReviewCursor[] = [];
  for (const entry of parsed.cursors) {
    if (!isDynamicRecord(entry)) throw new Error("Stored cursor entry is invalid.");
    if (typeof entry.agentId !== "string" || typeof entry.cursor !== "string") {
      throw new Error("Stored cursor entry is invalid.");
    }
    if (entry.threadId !== null && typeof entry.threadId !== "string") {
      throw new Error("Stored cursor entry is invalid.");
    }
    fileCursors.push({ agentId: entry.agentId, threadId: entry.threadId, cursor: entry.cursor });
  }
  return { gets, afterDelete, afterForget, fileCursors };
}

const wiredExpected = await wiredRun(true);
const wiredActual = await wiredRun(false);
record(
  "wired:store-flow",
  same(wiredActual, wiredExpected) &&
    same(wiredActual, {
      gets: ["c1", "c2", "c3", null],
      afterDelete: null,
      afterForget: [null, "c3"],
      fileCursors: [{ agentId: "agent-2", threadId: null, cursor: "c3" }],
    }),
  true,
);

const nonascii = memoryCursorGetNative([{ agentId: "agent-1", threadId: null, cursor: "café" }], "agent-1", null);
record("get:nonascii-fallback", nonascii === undefined, false);

process.env.OPENBOT_MEMORY_REVIEW_CURSORS_DISABLED = "1";
const disabledKey = conversationKeyNative("agent-1", null);
const disabledGet = memoryCursorGetNative(entries, "agent-1", null);
delete process.env.OPENBOT_MEMORY_REVIEW_CURSORS_DISABLED;
record("disabled:facade-fallback", disabledKey === undefined && disabledGet === undefined, false);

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
  throw new Error(`${report.failed} memory review cursor case(s) differ. See ${join(outDir, "report.json")}`);
}
