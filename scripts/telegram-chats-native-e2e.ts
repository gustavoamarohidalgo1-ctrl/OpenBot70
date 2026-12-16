import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ThreadedEntry } from "../src/backend/messaging/messaging-history-store";
import type { ContextEntry } from "../src/backend/messaging/messaging-types";
import { TelegramChatState, TelegramChats } from "../src/backend/messaging/telegram/telegram-chats";
import {
  type TelegramHistoryEntryNative,
  telegramChatKeyNative,
  telegramKeepRecentNative,
  telegramThreadEvictionsNative,
} from "../src/backend/messaging/telegram/telegram-chats-native";
import { type NativeRecord, nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("messaging/telegram/telegram-chats", () =>
  resolve(import.meta.dirname, "../native/target/release"),
);

function telegramHistoryIndicesNative(
  input: NativeRecord<"TelegramHistoryIndicesInput", [TelegramHistoryEntryNative]>,
): number[] | undefined {
  if (typeof input.threadKey !== "string" || typeof input.beforeId !== "string") return undefined;
  if (input.afterId !== null && typeof input.afterId !== "string") return undefined;
  if (!Number.isFinite(input.nowMs)) return undefined;
  if (!Array.isArray(input.entries)) return undefined;
  for (const entry of input.entries) {
    if (typeof entry.id !== "string" || typeof entry.threadKey !== "string" || !Number.isFinite(entry.sentMs)) {
      return undefined;
    }
  }
  return callNative.decode("messagingChatIndices", { op: "historyIndices", ...input });
}

function telegramHistoryFromRecent(
  recent: readonly ThreadedEntry[],
  threadKey: string,
  afterId: string | null,
  beforeId: string,
  nowIso: string,
): ContextEntry[] {
  const nativeIndices = telegramHistoryIndicesNative({
    entries: recent.map((entry) => ({
      id: entry.id,
      sentMs: Date.parse(entry.sentAt),
      threadKey: entry.threadKey,
    })),
    threadKey,
    beforeId,
    afterId,
    nowMs: Date.parse(nowIso),
  });
  if (nativeIndices) {
    return nativeIndices
      .map((index) => recent[index])
      .filter((entry): entry is ThreadedEntry => entry !== undefined)
      .map(({ threadKey: _threadKey, ...entry }) => entry);
  }
  throw new Error("Native operation is unavailable.");
}
const outDir = join(import.meta.dir, "..", ".openbot-build", "telegram-chats-native-e2e");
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

{
  const decision = telegramKeepRecentNative(["10", "20", "30"], "25");
  record(
    "keep:insert-middle",
    decision?.keep === true && JSON.stringify(decision.order) === '["10","20","25","30"]',
    decision !== undefined,
  );
  const duplicate = telegramKeepRecentNative(["10", "20"], "20");
  record("keep:duplicate-rejected", duplicate?.keep === false, duplicate !== undefined);
  const full = Array.from({ length: 200 }, (_unused, index) => String(index + 1));
  const shifted = telegramKeepRecentNative(full, "201");
  record(
    "keep:shifts-oldest-at-cap",
    shifted?.shifted === true && shifted.order.length === 200 && shifted.order[0] === "2",
    shifted !== undefined,
  );
  record("keep:invalid-id-fallback", telegramKeepRecentNative(["a"], "b") === undefined, false);
  record("keep:nonascii-fallback", telegramKeepRecentNative(["café"], "1") === undefined, false);
}

record("evict:under-cap", JSON.stringify(telegramThreadEvictionsNative(["1", "2"], "3")) === "[]", true);
record(
  "evict:at-cap-plus-one",
  (() => {
    const keys = Array.from({ length: 2000 }, (_unused, index) => String(index + 1));
    const evict = telegramThreadEvictionsNative(keys, "2001");
    return evict !== undefined && evict.length === 1 && evict[0] === "1";
  })(),
  true,
);
record(
  "evict:re-remember-moves-newest",
  JSON.stringify(telegramThreadEvictionsNative(["1", "2", "3"], "1")) === "[]",
  true,
);

record("chatkey:join", telegramChatKeyNative("bot-1", "chat-9") === "bot-1:chat-9", true);
record("chatkey:nonascii-fallback", telegramChatKeyNative("café", "chat-9") === undefined, false);

function entry(id: string, threadKey: string, sentAt: string): ThreadedEntry {
  return { id, threadKey, authorName: "Ada", text: `msg-${id}`, sentAt };
}

const historyEntries = [
  entry("100", "thread-a", "2026-01-01T00:00:00.000Z"),
  entry("101", "thread-b", "2026-01-01T00:01:00.000Z"),
  entry("102", "thread-a", "2026-01-01T00:02:00.000Z"),
  entry("103", "thread-a", "2026-01-01T00:03:00.000Z"),
];

record(
  "history:thread-filter",
  JSON.stringify(
    telegramHistoryIndicesNative({
      entries: historyEntries.map((item) => ({
        id: item.id,
        sentMs: Date.parse(item.sentAt),
        threadKey: item.threadKey,
      })),
      threadKey: "thread-a",
      beforeId: "103",
      afterId: null,
      nowMs: Date.parse("2026-01-01T00:10:00.000Z"),
    }),
  ) === "[0,2]",
  true,
);
record(
  "history:preceding-window",
  JSON.stringify(
    telegramHistoryFromRecent(historyEntries, "102", null, "102", "2026-01-01T00:10:00.000Z").map((item) => item.id),
  ) === JSON.stringify(["100", "101"]),
  true,
);
record(
  "history:invalid-id-fallback",
  telegramHistoryIndicesNative({
    entries: [{ id: "abc", sentMs: 0, threadKey: "thread-a" }],
    threadKey: "thread-a",
    beforeId: "103",
    afterId: null,
    nowMs: 0,
  }) === undefined,
  false,
);

process.env.OPENBOT_TELEGRAM_CHATS_DISABLED = "1";
record("disabled-env:keep-fallback", telegramKeepRecentNative(["1"], "2") === undefined, false);
record(
  "disabled-env:wired-fallback",
  (() => {
    const state = new TelegramChatState("Chat", "bot");
    state.rememberMessage({
      id: "1",
      threadKey: "thread-a",
      text: "one",
      sentAt: "2026-01-01T00:00:00.000Z",
      authorName: "Ada",
      authorId: "u1",
    });
    state.rememberMessage({
      id: "1",
      threadKey: "thread-a",
      text: "dup",
      sentAt: "2026-01-01T00:00:01.000Z",
      authorName: "Ada",
      authorId: "u1",
    });
    return state.recentEntries().length === 1;
  })(),
  false,
);
delete process.env.OPENBOT_TELEGRAM_CHATS_DISABLED;

{
  const state = new TelegramChatState("Chat", "bot");
  state.rememberMessage({
    id: "2",
    threadKey: "thread-a",
    text: "two",
    sentAt: "2026-01-01T00:01:00.000Z",
    authorName: "Ada",
    authorId: "u1",
  });
  state.rememberMessage({
    id: "1",
    threadKey: "thread-a",
    text: "one",
    sentAt: "2026-01-01T00:00:00.000Z",
    authorName: "Ada",
    authorId: "u1",
  });
  state.rememberMessage({
    id: "2",
    threadKey: "thread-a",
    text: "dup",
    sentAt: "2026-01-01T00:02:00.000Z",
    authorName: "Ada",
    authorId: "u1",
  });
  const ids = state.recentEntries().map((item) => item.id);
  record("wired:remember-dedupe-and-sort", JSON.stringify(ids) === '["1","2"]', true);
  state.rememberName("u1", "Ada");
  state.rememberName("u1", "");
  record("wired:name-kept", state.name("u1") === "Ada", true);
  state.rememberThread(10, "thread-a");
  state.rememberThread(11, "thread-b");
  record("wired:thread-memory", state.threadOf(10) === "thread-a" && state.threadOf(11) === "thread-b", true);
}

{
  const chats = new TelegramChats();
  const first = chats.get("bot-1", "chat-9", "Title", "botname");
  const second = chats.get("bot-1", "chat-9", "Ignored", "newbot");
  record("wired:chat-reuse-updates-username", first === second && second.botUsername === "newbot", true);
  const other = chats.get("bot-1", "chat-10", "Other", "botname");
  record("wired:different-chat-new-state", other !== first, true);
}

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
  throw new Error(`${report.failed} telegram chats case(s) differ. See ${join(outDir, "report.json")}`);
}
