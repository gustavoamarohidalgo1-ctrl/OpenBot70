import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { chunkMarkdown } from "../src/backend/messaging/messaging-chunks";
import type { ThreadedEntry } from "../src/backend/messaging/messaging-history-store";
import { matchesHistoryFilter } from "../src/backend/messaging/messaging-history-store";
import type { ContextEntry, HistoryFilter, InboundMessage } from "../src/backend/messaging/messaging-types";
import { TelegramChatState } from "../src/backend/messaging/telegram/telegram-chats";
import {
  type TelegramHistoryEntryNative,
  telegramRecentFromRecentNative,
} from "../src/backend/messaging/telegram/telegram-chats-native";
import {
  escapeHtmlNative,
  hasTelegramMentionNative,
  resolveTelegramBinary,
  type TelegramDownloadGate,
  type TelegramRateLimitInput,
  type TelegramRateLimitStep,
  type TelegramReactPlan,
  type TelegramUploadGate,
  telegramAddEmojiPlanNative,
  telegramAnswerErrorNative,
  telegramAnswerModeNative,
  telegramChunksNative,
  telegramContentNative,
  telegramDownloadGateNative,
  telegramHistoryNative,
  telegramHtmlNative,
  telegramLinkNative,
  telegramMentionIdsNative,
  telegramMigrationNative,
  telegramNotModifiedNative,
  telegramParseUpdateNative,
  telegramPlacementNative,
  telegramPlainTextNative,
  telegramRateLimitStepNative,
  telegramReactPlanNative,
  telegramRecentNative,
  telegramRemovalNative,
  telegramReplyThreadKeyNative,
  telegramRouteNative,
  telegramUnparsableNative,
  telegramUpdateEventNative,
  telegramUploadGateNative,
  translate,
} from "../src/backend/messaging/telegram/telegram-native";
import { operations as nativeOps } from "../src/backend/messaging/telegram/telegram-render-native";

function escapeHtml(text: string): string {
  const native = nativeOps.telegramEscapeHtmlNative(text);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

import { type NativeRecord, nativeAdapter } from "../src/backend/native-request";

const TELEGRAM_REACTIONS: Record<string, string> = {
  received: "👀",
  done: "👌",
  failed: "💔",
  stopped: "🫡",
};
function telegramContentPlan(
  rendered: string,
  names: readonly (readonly [string, string])[],
  buttons: readonly { label: string; action: string; token: string }[],
  prefixes: Readonly<Record<string, string>>,
) {
  const byId = new Map(names);
  const text = rendered.replace(
    /@⁠?([0-9]+)/gu,
    (_match, userId: string) => `<a href="tg://user?id=${userId}">${escapeHtml(byId.get(userId) ?? userId)}</a>`,
  );
  return {
    text,
    replyMarkup: buttons.length
      ? {
          inline_keyboard: [
            buttons.map((button) => ({
              text: button.label,
              callback_data: `${prefixes[button.action] ?? ""}${button.token}`,
            })),
          ],
        }
      : null,
  };
}
function telegramReactPlan(chatId: number, messageId: number, reaction: string, on: boolean) {
  return {
    method: "setMessageReaction",
    params: {
      chat_id: chatId,
      message_id: messageId,
      reaction: on ? [{ type: "emoji", emoji: TELEGRAM_REACTIONS[reaction] }] : [],
    },
  };
}

const TELEGRAM_CHUNK_CHARACTERS = 3_800;
export function telegramChunks(markdown: string): string[] {
  return slackChunks(markdown, TELEGRAM_CHUNK_CHARACTERS);
}

import {
  parseTelegramUpdate,
  type TelegramReplyThreadKeySnapshot,
  type TelegramUpdateEvent,
  telegramReplyThreadKeyFromSnapshot,
  telegramThreadKey,
} from "../src/backend/messaging/telegram/telegram-updates";
import { nativeField } from "../src/backend/messaging/translation-replies";

const callNative = nativeAdapter("messaging/telegram/telegram-chats", () =>
  resolve(import.meta.dirname, "../native/target/release"),
);

const telegramThreadKeyNative = translate("telegram.threadKey", nativeField("messagingFieldThreadKey", "threadKey"));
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

const SLACK_CHUNK_CHARACTERS = 3_900;

function slackChunks(text: string, limit = SLACK_CHUNK_CHARACTERS): string[] {
  return chunkMarkdown(text, limit);
}

export function telegramRateLimitDecision(input: TelegramRateLimitInput): TelegramRateLimitStep {
  if (!input.isCallError || input.errorCode !== 429 || input.attempt >= input.retries)
    return { action: "fail", waitS: 0, notice: false };
  const waitS = Math.min(Math.max(input.retryAfter ?? 1, 1), input.waitLimitS);
  return { action: "retry", waitS, notice: waitS > input.noticeS };
}

export function telegramAddEmojiPlan(chatId: number, messageId: number, emoji: string): TelegramReactPlan {
  return {
    method: "setMessageReaction",
    params: {
      chat_id: chatId,
      message_id: messageId,
      reaction: [{ type: "emoji", emoji }],
    },
  };
}

export function telegramUploadGateDecision(size: number, limit: number): TelegramUploadGate {
  return { skip: size === 0 || size > limit };
}

export function telegramDownloadGateDecision(
  hasFileToken: boolean,
  fileSize: number | null,
  maxBytes: number,
): TelegramDownloadGate {
  if (!hasFileToken) return { action: "fail", code: "no_file_token" };
  if ((fileSize ?? 0) > maxBytes) return { action: "fail", code: "file_too_large" };
  return { action: "download", code: null };
}

export function telegramAnswerModeDecision(byteLength: number, limit: number): "html" | "plain" {
  return byteLength > limit ? "plain" : "html";
}

export function telegramAnswerErrorDecision(isUnparsable: boolean): "plain" | "fail" {
  return isUnparsable ? "plain" : "fail";
}

export function telegramNotModifiedDecision(isCallError: boolean, errorCode: number | null, message: string): boolean {
  return isCallError && errorCode === 400 && /not modified/iu.test(message);
}

export function telegramUnparsableDecision(isCallError: boolean, errorCode: number | null, message: string): boolean {
  return isCallError && errorCode === 400 && /parse entities/iu.test(message);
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
function telegramRecentFromRecent(
  recent: readonly ThreadedEntry[],
  threadKey: string | null,
  limit: number,
  filter: HistoryFilter,
): ContextEntry[] {
  const native = telegramRecentFromRecentNative({
    threadKey,
    limit,
    items: recent.map((entry) => ({
      threadKey: entry.threadKey,
      matches: matchesHistoryFilter(entry, filter),
      entry,
    })),
  });
  if (native) {
    const parsed: ContextEntry[] = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}

const hasTelegramMention = (...args: Parameters<typeof hasTelegramMentionNative>) =>
  Effect.runSync(hasTelegramMentionNative(...args));
const telegramHtml = (...args: Parameters<typeof telegramHtmlNative>) => Effect.runSync(telegramHtmlNative(...args));
const telegramMentionIds = (...args: Parameters<typeof telegramMentionIdsNative>) =>
  Effect.runSync(telegramMentionIdsNative(...args));
const telegramPlainText = (...args: Parameters<typeof telegramPlainTextNative>) =>
  Effect.runSync(telegramPlainTextNative(...args));
const telegramLink = (...args: Parameters<typeof telegramLinkNative>) => Effect.runSync(telegramLinkNative(...args));
const telegramMigration = (...args: Parameters<typeof telegramMigrationNative>) =>
  Effect.runSync(telegramMigrationNative(...args));
const telegramPlacement = (...args: Parameters<typeof telegramPlacementNative>) =>
  Effect.runSync(telegramPlacementNative(...args));
const telegramRemoval = (...args: Parameters<typeof telegramRemovalNative>) =>
  Effect.runSync(telegramRemovalNative(...args));
const telegramRouteFromEvent = (...args: Parameters<typeof telegramRouteNative>) =>
  Effect.runSync(telegramRouteNative(...args));
const telegramUpdateEvent = (...args: Parameters<typeof telegramUpdateEventNative>) =>
  Effect.runSync(telegramUpdateEventNative(...args));

const OUT = resolve(import.meta.dirname, "../.openbot-build/telegram-translation-parity-e2e");

const CODE = "Ab1_-xYz0123456789Ab1_-xYz0123456789Ab1_";

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const binary = resolveTelegramBinary();
  assert.ok(binary, "openbot-telegram binary not found. Run cargo build for the crate first.");
  const cases: string[] = [];
  const check = async (label: string, actual: Promise<unknown>, expected: unknown) => {
    assert.deepEqual(await actual, expected, `${label} differs`);
    cases.push(label);
  };

  const linkGroup = {
    message: {
      text: `/start ${CODE}`,
      chat: { id: -100123, type: "group", title: " My Group " },
    },
  };
  await check("link-group", runCauseEffect(telegramLinkNative(linkGroup)), telegramLink(linkGroup));
  const linkPrivate = {
    message: {
      text: `/start@${"BotName"} ${CODE}`,
      chat: { id: 55, type: "private", first_name: "Ada", last_name: "Lovelace" },
    },
  };
  await check("link-private", runCauseEffect(telegramLinkNative(linkPrivate)), telegramLink(linkPrivate));
  const linkBad = { message: { text: "/start short", chat: { id: 55, type: "private" } } };
  await check("link-bad-code", runCauseEffect(telegramLinkNative(linkBad)), telegramLink(linkBad));
  const linkPlain = { message: { text: "hello", chat: { id: 55, type: "private" } } };
  await check("link-not-start", runCauseEffect(telegramLinkNative(linkPlain)), telegramLink(linkPlain));

  const kicked = {
    my_chat_member: { new_chat_member: { user: { id: 999 }, status: "kicked" } },
  };
  await check(
    "removal-kicked",
    runCauseEffect(telegramRemovalNative(kicked, "999", "-100123")),
    telegramRemoval(kicked, "999", "-100123"),
  );
  const leftOther = {
    my_chat_member: { new_chat_member: { user: { id: 111 }, status: "left" } },
  };
  await check(
    "removal-other-user",
    runCauseEffect(telegramRemovalNative(leftOther, "999", "-100123")),
    telegramRemoval(leftOther, "999", "-100123"),
  );
  const migrated = { message: { chat: { id: -100123 }, migrate_to_chat_id: -100999 } };
  await check(
    "removal-migrated",
    runCauseEffect(telegramRemovalNative(migrated, "999", "-100123")),
    telegramRemoval(migrated, "999", "-100123"),
  );
  await check(
    "migration-number",
    runCauseEffect(telegramMigrationNative(migrated, "-100123")),
    telegramMigration(migrated, "-100123"),
  );
  await check(
    "migration-wrong-chat",
    runCauseEffect(telegramMigrationNative(migrated, "-100111")),
    telegramMigration(migrated, "-100111"),
  );

  await check(
    "placement-topic-reply",
    runCauseEffect(telegramPlacementNative({ platformChannelId: "C1", replyThreadId: "t12:345" })),
    telegramPlacement({ platformChannelId: "C1", replyThreadId: "t12:345" }),
  );
  await check(
    "placement-dm",
    runCauseEffect(telegramPlacementNative({ platformChannelId: "C1", replyThreadId: "dm" })),
    telegramPlacement({ platformChannelId: "C1", replyThreadId: "dm" }),
  );
  await check(
    "placement-null-thread",
    runCauseEffect(telegramPlacementNative({ platformChannelId: "C1", replyThreadId: null })),
    telegramPlacement({ platformChannelId: "C1", replyThreadId: null }),
  );
  await check(
    "placement-numeric-thread",
    runCauseEffect(telegramPlacementNative({ platformChannelId: "C1", replyThreadId: "777" })),
    telegramPlacement({ platformChannelId: "C1", replyThreadId: "777" }),
  );
  await check(
    "thread-key-topic",
    runCauseEffect(telegramThreadKeyNative({ platformChannelId: "C1", replyThreadId: "t12:345" })),
    telegramThreadKey({ platformChannelId: "C1", replyThreadId: "t12:345" }),
  );
  await check(
    "thread-key-null",
    runCauseEffect(telegramThreadKeyNative({ platformChannelId: "C1", replyThreadId: null })),
    telegramThreadKey({ platformChannelId: "C1", replyThreadId: null }),
  );

  const richMarkdown =
    '# Title\n**bold** and *it* and _under_ and ~~gone~~ [link](https://x.y) `code **raw**`\n> quoted **b**\n- item one\n```ts\nconst x = "<tag>";\n```\nafter <@12345> mention';
  const mentionName = (userId: string) => `User${userId}`;
  await check(
    "html-rich-mentions",
    runCauseEffect(telegramHtmlNative(richMarkdown, mentionName)),
    telegramHtml(richMarkdown, mentionName),
  );
  await check("html-rich-inert", runCauseEffect(telegramHtmlNative(richMarkdown)), telegramHtml(richMarkdown));
  await check(
    "html-nested-styles",
    runCauseEffect(telegramHtmlNative("**bold *it* end** plain")),
    telegramHtml("**bold *it* end** plain"),
  );
  await check(
    "html-unclosed-fence",
    runCauseEffect(telegramHtmlNative("```\nopen code")),
    telegramHtml("```\nopen code"),
  );
  await check(
    "plain-text-inert",
    runCauseEffect(telegramPlainTextNative("mail a@b.com and @user_name done")),
    telegramPlainText("mail a@b.com and @user_name done"),
  );
  await check(
    "has-mention-plain",
    runCauseEffect(hasTelegramMentionNative("hi @12345")),
    hasTelegramMention("hi @12345"),
  );
  await check("has-mention-code", runCauseEffect(hasTelegramMentionNative("`@12345`")), hasTelegramMention("`@12345`"));
  await check(
    "has-mention-fence",
    runCauseEffect(hasTelegramMentionNative("```\n@12345\n```")),
    hasTelegramMention("```\n@12345\n```"),
  );
  await check(
    "has-mention-username",
    runCauseEffect(hasTelegramMentionNative("hi @abcde there")),
    hasTelegramMention("hi @abcde there"),
  );
  await check(
    "has-mention-short",
    runCauseEffect(hasTelegramMentionNative("hi @ab there")),
    hasTelegramMention("hi @ab there"),
  );
  await check("escape-html", runCauseEffect(escapeHtmlNative("<a & b>")), escapeHtml("<a & b>"));
  const longText = "word ".repeat(1_200);
  await check("chunks-long", runCauseEffect(telegramChunksNative(longText)), telegramChunks(longText));

  const probeState = (state: TelegramChatState) => ({
    title: state.title,
    botUsername: state.botUsername,
    names: ["111", "222", "999"].map((id) => [id, state.name(id)]),
    threads: [10, 15, 20, 21, 30].map((id) => [id, state.threadOf(id)]),
    recent: state.recent(null, 200),
  });
  const compareUpdateEvent = async (label: string, update: DynamicRecord, botId: string, chatId: string) => {
    const stateTs = new TelegramChatState("Old Title", "MyBot");
    const expected = telegramUpdateEvent(update, botId, chatId, stateTs);
    const stateNative = new TelegramChatState("Old Title", "MyBot");
    const actual = await runCauseEffect(telegramUpdateEventNative(update, botId, chatId, stateNative));
    assert.deepEqual(actual, expected, `${label} event differs`);
    assert.deepEqual(probeState(stateNative), probeState(stateTs), `${label} state differs`);
    cases.push(label);
  };

  await compareUpdateEvent(
    "update-private-direct",
    {
      message: {
        message_id: 10,
        from: { id: 111, first_name: "Ada" },
        chat: { id: 55, type: "private" },
        text: "hello there",
        date: 1735689600,
      },
    },
    "999",
    "55",
  );
  await compareUpdateEvent(
    "update-group-filtered",
    {
      message: {
        message_id: 20,
        from: { id: 222, first_name: "Bob", last_name: "Ray" },
        chat: { id: -100123, type: "group" },
        text: "random chatter",
        date: 1735689600,
      },
    },
    "999",
    "-100123",
  );
  await compareUpdateEvent(
    "update-group-mention",
    {
      message: {
        message_id: 21,
        from: { id: 222, first_name: "Bob" },
        chat: { id: -100123, type: "group" },
        text: "@MyBot hi",
        entities: [{ type: "mention", offset: 0, length: 6 }],
        date: 1735689600,
      },
    },
    "999",
    "-100123",
  );
  await compareUpdateEvent(
    "update-reply-to-bot",
    {
      message: {
        message_id: 21,
        from: { id: 222, first_name: "Bob" },
        chat: { id: -100123, type: "group" },
        text: "thanks bot",
        date: 1735689600,
        reply_to_message: {
          message_id: 15,
          from: { id: 999, is_bot: true, first_name: "OpenBot" },
          text: "bot said",
          date: 1735689500,
        },
      },
    },
    "999",
    "-100123",
  );
  await compareUpdateEvent(
    "update-reply-to-human-quote",
    {
      message: {
        message_id: 21,
        from: { id: 111, first_name: "Ada" },
        chat: { id: -100123, type: "group" },
        text: "my reply",
        date: 1735689600,
        reply_to_message: {
          message_id: 15,
          from: { id: 222, first_name: "Bob", last_name: "Ray" },
          text: "earlier words",
          date: 1735689500,
        },
        quote: { text: "quoted words" },
      },
    },
    "999",
    "-100123",
  );
  await compareUpdateEvent(
    "update-callback-accept",
    {
      callback_query: {
        id: "cb1",
        from: { id: 222, first_name: "Eve" },
        message: { message_id: 30, chat: { id: -100123 }, date: 1735689600 },
        data: "a:tok123",
      },
    },
    "999",
    "-100123",
  );
  await compareUpdateEvent(
    "update-renamed",
    {
      message: {
        message_id: 40,
        from: { id: 222, first_name: "Bob" },
        chat: { id: -100123, type: "group" },
        new_chat_title: " New Name ",
        date: 1735689600,
      },
    },
    "999",
    "-100123",
  );
  await compareUpdateEvent(
    "update-start-command",
    {
      message: {
        message_id: 50,
        from: { id: 111, first_name: "Ada" },
        chat: { id: 55, type: "private" },
        text: `/start ${CODE}`,
        date: 1735689600,
      },
    },
    "999",
    "55",
  );
  await compareUpdateEvent(
    "update-bot-sender-null",
    {
      message: {
        message_id: 60,
        from: { id: 999, is_bot: true, first_name: "OpenBot" },
        chat: { id: 55, type: "private" },
        text: "bot says",
        date: 1735689600,
      },
    },
    "999",
    "55",
  );
  await compareUpdateEvent(
    "update-removed",
    { my_chat_member: { new_chat_member: { user: { id: 999 }, status: "kicked" } } },
    "999",
    "-100123",
  );

  const histEntry = (
    id: string,
    threadKey: string,
    sentAt: string,
    extra: Partial<ThreadedEntry> = {},
  ): ThreadedEntry => ({
    id,
    threadKey,
    authorName: "Ann",
    text: `text ${id}`,
    sentAt,
    ...extra,
  });
  const mixedRecent: ThreadedEntry[] = [
    histEntry("1", "t1", "2026-01-01T00:00:00.000Z", { text: "Hello world" }),
    histEntry("2", "t1", "2026-01-01T00:05:00.000Z"),
    histEntry("3", "dm", "2026-01-01T00:10:00.000Z"),
    histEntry("abc", "t1", "2026-01-01T00:12:00.000Z"),
    histEntry("4", "t1", "not-a-date"),
    histEntry("5", "t1", "2026-01-01", { authorName: "Hello", text: "other words" }),
    histEntry("6", "dm", "2026-01-01T00:20:00.000Z", {
      authorName: "Bob",
      text: "world peace",
      files: [{ id: "F1", name: "a.png", mimeType: "image/png", size: 42, url: "https://cdn/a", path: "/tmp/a.png" }],
    }),
  ];
  const checkHistory = async (
    label: string,
    recent: ThreadedEntry[],
    threadKey: string,
    afterId: string | null,
    beforeId: string,
    nowIso: string,
  ) => {
    await check(
      label,
      runCauseEffect(telegramHistoryNative(recent, threadKey, afterId, beforeId, nowIso)),
      telegramHistoryFromRecent(recent, threadKey, afterId, beforeId, nowIso),
    );
  };
  const checkRecent = async (
    label: string,
    recent: ThreadedEntry[],
    threadKey: string | null,
    limit: number,
    filter: { query?: string; before?: string },
  ) => {
    await check(
      label,
      runCauseEffect(telegramRecentNative(recent, threadKey, limit, filter)),
      telegramRecentFromRecent(recent, threadKey, limit, filter),
    );
  };
  await checkHistory("history-thread", mixedRecent, "t1", null, "10", "2026-01-01T02:00:00.000Z");
  await checkHistory("history-after", mixedRecent, "t1", "1", "10", "2026-01-01T02:00:00.000Z");
  const precedingRecent: ThreadedEntry[] = [
    histEntry("5", "x", "2026-01-01T00:44:00.000Z"),
    histEntry("6", "x", "2026-01-01T06:15:00+05:30"),
    histEntry("7", "x", "bad"),
  ];
  for (let id = 8; id <= 19; id++) {
    precedingRecent.push(histEntry(String(id), "x", `2026-01-01T00:${45 + (id - 6)}:00.000Z`));
  }
  precedingRecent.push(histEntry("20", "x", "2026-01-01T01:00:00.000Z"));
  await checkHistory("history-preceding", precedingRecent, "20", null, "20", "2026-01-01T02:00:00.000Z");
  await checkHistory(
    "history-preceding-missing-first",
    precedingRecent.slice(0, -1),
    "99",
    null,
    "99",
    "2026-01-01T01:00:00.000Z",
  );
  await checkRecent("recent-all-limit", mixedRecent, null, 3, {});
  await checkRecent("recent-thread", mixedRecent, "t1", 10, {});
  await checkRecent("recent-query-words", mixedRecent, null, 10, { query: "HELLO world" });
  const manyWords = histEntry("9", "t1", "2026-01-01T01:00:00.000Z", {
    text: "w1 w2 w3 w4 w5 w6 w7 w8",
  });
  await checkRecent("recent-query-eight-word-cap", [...mixedRecent, manyWords], null, 10, {
    query: "w1 w2 w3 w4 w5 w6 w7 w8 w9 w10",
  });
  await checkRecent("recent-before", mixedRecent, null, 10, { before: "2026-01-01T00:10:00.000Z" });
  await checkRecent("recent-limit-zero", mixedRecent, null, 0, {});
  await checkRecent("recent-limit-negative", mixedRecent, null, -2, {});
  await checkRecent("recent-files-preserved", mixedRecent, "dm", 10, {});

  const rateLimit = async (label: string, input: Parameters<typeof telegramRateLimitStepNative>[0]) => {
    await check(label, runCauseEffect(telegramRateLimitStepNative(input)), telegramRateLimitDecision(input));
  };
  await rateLimit("rate-limit-clamp-low", {
    isCallError: true,
    errorCode: 429,
    retryAfter: 0,
    attempt: 0,
    retries: 3,
    waitLimitS: 60,
    noticeS: 5,
  });
  await rateLimit("rate-limit-clamp-high", {
    isCallError: true,
    errorCode: 429,
    retryAfter: 120,
    attempt: 0,
    retries: 3,
    waitLimitS: 60,
    noticeS: 5,
  });
  await rateLimit("rate-limit-missing-after", {
    isCallError: true,
    errorCode: 429,
    retryAfter: null,
    attempt: 0,
    retries: 3,
    waitLimitS: 60,
    noticeS: 5,
  });
  await rateLimit("rate-limit-notice-boundary", {
    isCallError: true,
    errorCode: 429,
    retryAfter: 5,
    attempt: 0,
    retries: 3,
    waitLimitS: 60,
    noticeS: 5,
  });
  await rateLimit("rate-limit-notice-over", {
    isCallError: true,
    errorCode: 429,
    retryAfter: 6,
    attempt: 0,
    retries: 3,
    waitLimitS: 60,
    noticeS: 5,
  });
  await rateLimit("rate-limit-fail-not-429", {
    isCallError: true,
    errorCode: 500,
    retryAfter: 2,
    attempt: 0,
    retries: 3,
    waitLimitS: 60,
    noticeS: 5,
  });
  await rateLimit("rate-limit-fail-not-call-error", {
    isCallError: false,
    errorCode: 429,
    retryAfter: 2,
    attempt: 0,
    retries: 3,
    waitLimitS: 60,
    noticeS: 5,
  });
  await rateLimit("rate-limit-fail-exhausted", {
    isCallError: true,
    errorCode: 429,
    retryAfter: 2,
    attempt: 3,
    retries: 3,
    waitLimitS: 60,
    noticeS: 5,
  });
  await rateLimit("rate-limit-retry-last-attempt", {
    isCallError: true,
    errorCode: 429,
    retryAfter: 2.5,
    attempt: 2,
    retries: 3,
    waitLimitS: 60,
    noticeS: 5,
  });

  const content = async (
    label: string,
    rendered: string,
    names: readonly (readonly [string, string])[],
    buttons: readonly { label: string; action: string; token: string }[],
  ) => {
    await check(
      label,
      runCauseEffect(telegramContentNative(rendered, names, buttons, { accept: "a:", decline: "d:", stop: "s:" })),
      telegramContentPlan(rendered, names, buttons, { accept: "a:", decline: "d:", stop: "s:" }),
    );
  };
  await content("content-no-buttons", "hi @123", [["123", 'Ann <x> & "q"']], []);
  await content(
    "content-buttons",
    "pick one",
    [],
    [
      { label: "OK", action: "accept", token: "tok1" },
      { label: "Stop", action: "stop", token: "tok2" },
    ],
  );
  await content("content-unknown-name", "hey @999", [], []);
  await content(
    "content-multiple-mentions",
    "@123 and @⁠456 and @123",
    [
      ["123", "Ann"],
      ["456", "Bob"],
    ],
    [],
  );
  await content("content-no-mention", "plain <b>text</b>", [], [{ label: "No", action: "decline", token: "tok3" }]);
  await content("content-incomplete-placeholder", "open @123 tail", [["123", "Ann"]], []);

  const checkReactPlan = async (
    label: string,
    chatId: number,
    messageId: number,
    reaction: Parameters<typeof telegramReactPlan>[2],
    on: boolean,
  ) => {
    await check(
      label,
      runCauseEffect(telegramReactPlanNative(chatId, messageId, reaction, on)),
      telegramReactPlan(chatId, messageId, reaction, on),
    );
  };
  await checkReactPlan("react-received-on", -1001234567890, 42, "received", true);
  await checkReactPlan("react-done-on", -1001234567890, 42, "done", true);
  await checkReactPlan("react-failed-on", -1001234567890, 42, "failed", true);
  await checkReactPlan("react-stopped-on", -1001234567890, 42, "stopped", true);
  await checkReactPlan("react-received-off", -1001234567890, 42, "received", false);
  await checkReactPlan("react-done-off-dm", 55, 7, "done", false);
  await checkReactPlan("react-stopped-on-dm", 55, 7, "stopped", true);
  await check(
    "add-emoji-custom",
    runCauseEffect(telegramAddEmojiPlanNative(-1001234567890, 42, "🔥")),
    telegramAddEmojiPlan(-1001234567890, 42, "🔥"),
  );
  await check(
    "add-emoji-dm",
    runCauseEffect(telegramAddEmojiPlanNative(55, 7, "👀")),
    telegramAddEmojiPlan(55, 7, "👀"),
  );

  const routeMessage: InboundMessage = {
    dedupKey: "-100123:21",
    platformChannelId: "-100123",
    threadKey: "t1",
    target: { platformChannelId: "-100123", replyThreadId: "t1:21" },
    platformMessageId: "21",
    isDirect: false,
    requiresLink: true,
    authorId: "222",
    text: "hello",
    mentionedUserIds: [],
    files: [],
    replyTo: null,
  };
  const checkRouteEvent = async (label: string, event: TelegramUpdateEvent | null) => {
    await check(label, runCauseEffect(telegramRouteNative(event)), telegramRouteFromEvent(event));
  };
  await checkRouteEvent("route-none", null);
  await checkRouteEvent("route-message", { type: "message", message: routeMessage });
  await checkRouteEvent("route-removed-migrated", { type: "removed", migratedTo: "-100999" });
  await checkRouteEvent("route-removed-null", { type: "removed", migratedTo: null });
  await checkRouteEvent("route-renamed", { type: "renamed", title: "New Name" });
  await checkRouteEvent("route-action-approval", {
    type: "action",
    callbackQueryId: "cb1",
    action: {
      type: "approval",
      decision: "accept",
      token: "tok1",
      actorId: "222",
      target: { platformChannelId: "-100123", replyThreadId: "t1:21" },
      platformMessageId: "21",
    },
  });
  await checkRouteEvent("route-action-null", { type: "action", callbackQueryId: "cb9", action: null });
  const checkReplyThreadKey = async (label: string, snapshot: TelegramReplyThreadKeySnapshot) => {
    await check(
      label,
      runCauseEffect(telegramReplyThreadKeyNative(snapshot)),
      telegramReplyThreadKeyFromSnapshot(snapshot),
    );
  };
  await checkReplyThreadKey("reply-key-remembered", { threadKey: "777", answeredId: 777, rememberedThreadKey: "t3" });
  await checkReplyThreadKey("reply-key-not-remembered", {
    threadKey: "777",
    answeredId: 777,
    rememberedThreadKey: null,
  });
  await checkReplyThreadKey("reply-key-colon-reply", { threadKey: "t1", answeredId: null, rememberedThreadKey: "tX" });
  await checkReplyThreadKey("reply-key-dm", { threadKey: "dm", answeredId: null, rememberedThreadKey: null });
  await checkReplyThreadKey("reply-key-empty-thread", { threadKey: "", answeredId: 0, rememberedThreadKey: null });
  await checkReplyThreadKey("reply-key-empty-remembered", { threadKey: "", answeredId: 0, rememberedThreadKey: "t0" });
  await checkReplyThreadKey("reply-key-topic", { threadKey: "t12", answeredId: null, rememberedThreadKey: null });
  const checkMentionIds = async (label: string, rendered: string) => {
    await check(label, runCauseEffect(telegramMentionIdsNative(rendered)), telegramMentionIds(rendered));
  };
  await checkMentionIds("mention-ids-plain", "no placeholders here");
  await checkMentionIds("mention-ids-one", "a \uE000@12345\uE000 b");
  await checkMentionIds("mention-ids-word-joiner", "a \uE000@\u206012345\uE000 b");
  await checkMentionIds("mention-ids-dedup-order", "\uE000@222\uE000 x \uE000@111\uE000 y \uE000@222\uE000");
  await checkMentionIds("mention-ids-no-closing", "a \uE000@12345 b");
  await checkMentionIds("mention-ids-no-digits", "a \uE000@abc\uE000 b");
  await checkMentionIds("mention-ids-plain-at", "mail @12345 plain");
  await checkMentionIds("mention-ids-adjacent", "\uE000@1\uE000\uE000@22\uE000");
  const checkParseUpdate = async (label: string, text: string) => {
    const body = new TextEncoder().encode(text);
    await check(label, runCauseEffect(telegramParseUpdateNative(text, body)), parseTelegramUpdate(body));
  };
  await checkParseUpdate("parse-update-valid", '{"update_id":1,"message":{"message_id":9,"text":"hi"}}');
  await checkParseUpdate("parse-update-empty", "");
  await checkParseUpdate("parse-update-invalid-json", "not json");
  await checkParseUpdate("parse-update-array", "[1,2,3]");
  await checkParseUpdate("parse-update-string", '"hello"');
  await checkParseUpdate("parse-update-number", "42");
  await checkParseUpdate("parse-update-null", "null");
  await checkParseUpdate("parse-update-lone-surrogate", '{"update_id":1,"message":{"text":"\\ud83d"}}');

  await check(
    "upload-gate-empty",
    runCauseEffect(telegramUploadGateNative(0, 100)),
    telegramUploadGateDecision(0, 100),
  );
  await check(
    "upload-gate-normal",
    runCauseEffect(telegramUploadGateNative(50, 100)),
    telegramUploadGateDecision(50, 100),
  );
  await check(
    "upload-gate-at-limit",
    runCauseEffect(telegramUploadGateNative(100, 100)),
    telegramUploadGateDecision(100, 100),
  );
  await check(
    "upload-gate-over-limit",
    runCauseEffect(telegramUploadGateNative(101, 100)),
    telegramUploadGateDecision(101, 100),
  );
  await check(
    "download-gate-no-token",
    runCauseEffect(telegramDownloadGateNative(false, 10, 100)),
    telegramDownloadGateDecision(false, 10, 100),
  );
  await check(
    "download-gate-no-token-precedence",
    runCauseEffect(telegramDownloadGateNative(false, 101, 100)),
    telegramDownloadGateDecision(false, 101, 100),
  );
  await check(
    "download-gate-too-large",
    runCauseEffect(telegramDownloadGateNative(true, 101, 100)),
    telegramDownloadGateDecision(true, 101, 100),
  );
  await check(
    "download-gate-at-limit",
    runCauseEffect(telegramDownloadGateNative(true, 100, 100)),
    telegramDownloadGateDecision(true, 100, 100),
  );
  await check(
    "download-gate-no-size",
    runCauseEffect(telegramDownloadGateNative(true, null, 100)),
    telegramDownloadGateDecision(true, null, 100),
  );

  await check(
    "answer-mode-at-limit",
    runCauseEffect(telegramAnswerModeNative(32_000, 32_000)),
    telegramAnswerModeDecision(32_000, 32_000),
  );
  await check(
    "answer-mode-over-limit",
    runCauseEffect(telegramAnswerModeNative(32_001, 32_000)),
    telegramAnswerModeDecision(32_001, 32_000),
  );
  await check(
    "answer-mode-empty",
    runCauseEffect(telegramAnswerModeNative(0, 32_000)),
    telegramAnswerModeDecision(0, 32_000),
  );
  await check(
    "answer-error-unparsable",
    runCauseEffect(telegramAnswerErrorNative(true)),
    telegramAnswerErrorDecision(true),
  );
  await check(
    "answer-error-other",
    runCauseEffect(telegramAnswerErrorNative(false)),
    telegramAnswerErrorDecision(false),
  );

  await check(
    "not-modified-match",
    runCauseEffect(telegramNotModifiedNative(true, 400, "Bad Request: message is not modified")),
    telegramNotModifiedDecision(true, 400, "Bad Request: message is not modified"),
  );
  await check(
    "not-modified-upper",
    runCauseEffect(telegramNotModifiedNative(true, 400, "MESSAGE IS NOT MODIFIED")),
    telegramNotModifiedDecision(true, 400, "MESSAGE IS NOT MODIFIED"),
  );
  await check(
    "not-modified-wrong-code",
    runCauseEffect(telegramNotModifiedNative(true, 403, "message is not modified")),
    telegramNotModifiedDecision(true, 403, "message is not modified"),
  );
  await check(
    "not-modified-not-call-error",
    runCauseEffect(telegramNotModifiedNative(false, null, "message is not modified")),
    telegramNotModifiedDecision(false, null, "message is not modified"),
  );
  await check(
    "not-modified-no-phrase",
    runCauseEffect(telegramNotModifiedNative(true, 400, "message changed")),
    telegramNotModifiedDecision(true, 400, "message changed"),
  );
  await check(
    "unparsable-match",
    runCauseEffect(telegramUnparsableNative(true, 400, "Bad Request: can't parse entities: Character '-' is reserved")),
    telegramUnparsableDecision(true, 400, "Bad Request: can't parse entities: Character '-' is reserved"),
  );
  await check(
    "unparsable-upper",
    runCauseEffect(telegramUnparsableNative(true, 400, "PARSE ENTITIES failed")),
    telegramUnparsableDecision(true, 400, "PARSE ENTITIES failed"),
  );
  await check(
    "unparsable-wrong-code",
    runCauseEffect(telegramUnparsableNative(true, 402, "can't parse entities")),
    telegramUnparsableDecision(true, 402, "can't parse entities"),
  );
  await check(
    "unparsable-not-call-error",
    runCauseEffect(telegramUnparsableNative(false, null, "can't parse entities")),
    telegramUnparsableDecision(false, null, "can't parse entities"),
  );
  await check(
    "unparsable-no-phrase",
    runCauseEffect(telegramUnparsableNative(true, 400, "entity parse failed")),
    telegramUnparsableDecision(true, 400, "entity parse failed"),
  );

  const report = { ok: true, binary, cases, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, scenariosEqual: true, cases })}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
