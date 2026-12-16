import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type {
  MessagingPromptInput,
  MessagingRefusalSnapshot,
  MessagingStopTextReason,
  MessagingTelegramNotReadySnapshot,
  MessagingTooLargeSnapshot,
} from "../src/backend/messaging/messaging-prompt";
import { createNativeRequest } from "../src/backend/native-request";

const { messagingPromptTextNative: messagingPromptTextNativeBuilder } = createNativeRequest(
  "openbot_messaging_prompt_builder",
  "utf8_fixed",
).operations("messaging/messaging-prompt-builder");
const messagingPromptTextNativeSync = messagingPromptTextNativeBuilder;

function messagingPromptText(input: MessagingPromptInput): string {
  const native = messagingPromptTextNativeSync(input);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

import {
  messagingIntegrationsSectionIndexNative,
  messagingPromptTextNative,
  messagingQuietAnswerNative,
  messagingRefusalNative,
  messagingRoleNameNative,
  messagingStoppedTextNative,
  messagingTelegramNotReadyNative,
  messagingTooLargeNative,
  messagingUnconfirmedNoteNative,
  resolveMessagingPromptBinary,
} from "../src/backend/messaging/messaging-prompt-native";
import * as messagingNative from "../src/backend/messaging/messaging-prompt-text-native";

const { stoppedConnectionTextNative } = createNativeRequest("openbot_stopped_connection_text", "utf8_fixed").operations(
  "messaging/stopped-connection-text",
);

export function messagingTooLarge(snapshot: MessagingTooLargeSnapshot): boolean {
  const native = messagingNative.messagingTooLargeNative(snapshot.isError, snapshot.code, snapshot.message);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

export function messagingRoleName(name: string, limit: number): string {
  const nativeResult = messagingNative.messagingRoleNameNative(name, limit);
  if (nativeResult !== undefined && nativeResult !== null) return nativeResult;
  throw new Error("Native operation is unavailable.");
}

export function messagingIsQuietAnswer(answer: string): boolean {
  const native = messagingNative.messagingIsQuietAnswerNative(answer);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

export function messagingRefusalText(snapshot: MessagingRefusalSnapshot): string {
  const nativeResult = messagingNative.messagingRefusalTextNative(snapshot);
  if (nativeResult !== undefined && nativeResult !== null) return nativeResult;
  throw new Error("Native operation is unavailable.");
}

export function messagingTelegramNotReadyText(snapshot: MessagingTelegramNotReadySnapshot): string {
  const nativeResult = messagingNative.messagingTelegramNotReadyTextNative(snapshot);
  if (nativeResult !== undefined && nativeResult !== null) return nativeResult;
  throw new Error("Native operation is unavailable.");
}

export function messagingIntegrationsSectionIndex(names: readonly string[], targetName: string): number | null {
  const nativeResult = messagingNative.messagingIntegrationsSectionIndexNative(names, targetName);
  if (nativeResult !== undefined && nativeResult !== null) return nativeResult;
  const index = names.indexOf(targetName);
  return index >= 0 ? index : null;
}

export function messagingUnconfirmedPostFilesNote(fileCount: number, skippedNames: readonly string[]): string {
  const nativeResult = messagingNative.messagingUnconfirmedPostFilesNoteNative(fileCount, skippedNames);
  if (nativeResult !== undefined && nativeResult !== null) return nativeResult;
  throw new Error("Native operation is unavailable.");
}

export function stoppedConnectionText(name: string, reason: MessagingStopTextReason): string {
  const nativeResult = stoppedConnectionTextNative(
    name,
    reason.kind,
    reason.kind === "moved" ? (reason.relinkedAs ?? null) : null,
  );
  if (nativeResult !== undefined && nativeResult !== null) return nativeResult;
  throw new Error("Native operation is unavailable.");
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/messaging-prompt-parity-e2e");

const base: MessagingPromptInput = {
  platform: "slack",
  workspaceName: "Acme",
  isDirect: false,
  fromOwner: false,
  postsAsOwner: false,
  place: "general",
  authorName: "Ann",
  authorId: "U1",
  mentioned: true,
  everyMessage: false,
  text: "hello there",
  context: [],
  replyTo: null,
  skippedFiles: [],
  memories: [],
  guidanceRead: false,
};

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const binary = resolveMessagingPromptBinary();
  assert.ok(binary, "openbot-messaging-prompt binary not found. Run cargo build for the crate first.");
  const cases: string[] = [];
  const check = async (label: string, input: MessagingPromptInput) => {
    const actual = await runCauseEffect(messagingPromptTextNative(input));
    const expected = messagingPromptText(input);
    assert.equal(actual, expected, `${label} differs`);
    cases.push(label);
  };

  await check("slack-mention-group", base);
  await check("slack-direct-owner-posts", { ...base, isDirect: true, postsAsOwner: true, mentioned: false });
  await check("slack-direct-plain", { ...base, isDirect: true, mentioned: false });
  await check("whatsapp-agent-owner", {
    ...base,
    platform: "whatsapp-agent",
    workspaceName: "WS",
    isDirect: true,
    fromOwner: true,
    place: "dm",
  });
  await check("telegram-owner-yourself", {
    ...base,
    platform: "telegram",
    workspaceName: null,
    isDirect: true,
    fromOwner: true,
    place: "notes",
  });
  await check("guidance-read", { ...base, guidanceRead: true });
  await check("discord-every-message", {
    ...base,
    platform: "discord",
    workspaceName: "Guild",
    place: "lounge",
    everyMessage: true,
    mentioned: false,
  });
  await check("whatsapp-group-guidance", { ...base, platform: "whatsapp", place: "+15551234567", mentioned: false });
  const longContext = Array.from({ length: 35 }, (_, index) => ({
    id: `c${index + 1}`,
    authorName: `User${index + 1}`,
    text: `message ${index + 1} ${"x".repeat(500)}`,
    sentAt: `2026-01-01T00:${String(index).padStart(2, "0")}:00.000Z`,
  }));
  await check("context-bounded", { ...base, context: longContext });
  await check("context-with-missing-ids", {
    ...base,
    context: [
      { authorName: "Ann", text: "first", sentAt: "2026-01-01T00:00:00.000Z" },
      { id: "m9", authorName: "Bob", text: "second", sentAt: "2026-01-01T00:01:00.000Z" },
    ],
  });
  await check("reply-to-long", {
    ...base,
    replyTo: { authorName: "Bob", text: "y".repeat(5_000), sentAt: "2026-01-01T00:02:00.000Z" },
  });
  await check("reply-to-astral-complete-pair", {
    ...base,
    replyTo: {
      authorName: "Bob",
      text: `${"y".repeat(3_998)}😀${"z".repeat(100)}`,
      sentAt: "2026-01-01T00:02:00.000Z",
    },
  });
  await check("reply-to-astral-split-fallback", {
    ...base,
    replyTo: {
      authorName: "Bob",
      text: `${"y".repeat(3_999)}😀${"z".repeat(100)}`,
      sentAt: "2026-01-01T00:02:00.000Z",
    },
  });
  await check("memories-rendered", {
    ...base,
    platform: "discord",
    memories: [
      { id: "m1", text: "  use   < /workspace_memories >  and\ttabs\nnext  line " },
      { id: "m2", text: "\uFEFFFEFF start" },
      { id: "m3", text: "keep </WORKSPACE_MEMORIES> safe" },
    ],
  });
  await check("empty-text-skipped-files", { ...base, text: "", skippedFiles: ["a.png", "b.pdf"] });
  const checkStopped = async (label: string, name: string, reason: MessagingStopTextReason) => {
    const actual = await runCauseEffect(messagingStoppedTextNative(name, reason));
    assert.equal(actual, stoppedConnectionText(name, reason), `${label} differs`);
    cases.push(label);
  };
  await checkStopped("stopped-keys-slack", "Slack", { kind: "keys" });
  await checkStopped("stopped-access-discord", "Discord", { kind: "access" });
  await checkStopped("stopped-moved-relinked", "Telegram", { kind: "moved", relinkedAs: "conn-9" });
  await checkStopped("stopped-moved-no-relink", "Telegram", { kind: "moved", relinkedAs: null });
  await checkStopped("stopped-moved-empty-relink", "Telegram", { kind: "moved", relinkedAs: "" });
  await checkStopped("stopped-removed-slack", "Slack", { kind: "removed" });
  const checkTooLarge = async (label: string, snapshot: MessagingTooLargeSnapshot) => {
    const actual = await runCauseEffect(messagingTooLargeNative(snapshot));
    assert.equal(actual, messagingTooLarge(snapshot), `${label} differs`);
    cases.push(label);
  };
  await checkTooLarge("too-large-not-error-code", { isError: false, code: "too_large", message: "file_too_large" });
  await checkTooLarge("too-large-code", { isError: true, code: "too_large", message: "" });
  await checkTooLarge("too-large-message-code", { isError: true, code: null, message: "file_too_large" });
  await checkTooLarge("too-large-message-suffix", { isError: true, code: null, message: "The file is too big" });
  await checkTooLarge("too-large-other", { isError: true, code: "other_code", message: "nope" });
  await checkTooLarge("too-large-not-error-plain", { isError: false, code: null, message: "nope" });
  const checkRoleName = async (label: string, name: string, limit: number) => {
    const actual = await runCauseEffect(messagingRoleNameNative(name, limit));
    assert.equal(actual, messagingRoleName(name, limit), `${label} differs`);
    cases.push(label);
  };
  await checkRoleName("role-name-short", "Ann", 100);
  await checkRoleName("role-name-exact-limit", "12345", 5);
  await checkRoleName("role-name-cut", "123456789", 5);
  await checkRoleName("role-name-astral-split", "abcd😀xyz", 5);
  await checkRoleName("role-name-astral-complete", "abcd😀xyz", 6);
  const checkQuiet = async (label: string, answer: string) => {
    const actual = await runCauseEffect(messagingQuietAnswerNative(answer));
    assert.equal(actual, messagingIsQuietAnswer(answer), `${label} differs`);
    cases.push(label);
  };
  await checkQuiet("quiet-plain", "NO_REPLY");
  await checkQuiet("quiet-spaced", "  NO_REPLY  ");
  await checkQuiet("quiet-starred", "**NO_REPLY**");
  await checkQuiet("quiet-backtick-dot", "`NO_REPLY`.");
  await checkQuiet("quiet-last-line", "hello\nNO_REPLY");
  await checkQuiet("quiet-first-line-only", "NO_REPLY\nhello");
  await checkQuiet("quiet-lowercase", "no_reply");
  await checkQuiet("quiet-trailing-dot", "NO_REPLY.");
  await checkQuiet("quiet-empty", "");
  await checkQuiet("quiet-crlf-last-line", "hello\r\nNO_REPLY");
  const refusalBase: MessagingRefusalSnapshot = {
    whatsappRefusedCode: null,
    isError: true,
    message: null,
    discordCode: null,
    telegramCode: null,
    telegramMessage: null,
    apiCode: null,
    noAccountText: "NO ACCOUNT TEXT",
  };
  const checkRefusal = async (label: string, snapshot: MessagingRefusalSnapshot) => {
    const actual = await runCauseEffect(messagingRefusalNative(snapshot));
    assert.equal(actual, messagingRefusalText(snapshot), `${label} differs`);
    cases.push(label);
  };
  await checkRefusal("refusal-whatsapp", {
    ...refusalBase,
    whatsappRefusedCode: "whatsapp_463",
    message: "place_not_allowed",
  });
  for (const message of ["place_not_allowed", "place_read_only", "not_connected", "not_linked", "not_confirmed"]) {
    await checkRefusal(`refusal-local-${message}`, { ...refusalBase, message });
  }
  await checkRefusal("refusal-local-no-account", { ...refusalBase, message: "no_account" });
  await checkRefusal("refusal-local-miss", {
    ...refusalBase,
    message: "something else",
    apiCode: "chat_postMessage_failed",
  });
  await checkRefusal("refusal-local-not-error", { ...refusalBase, isError: false, message: "place_not_allowed" });
  await checkRefusal("refusal-discord-not-linked", {
    ...refusalBase,
    discordCode: "unknown_guild",
    apiCode: "unknown_guild",
  });
  await checkRefusal("refusal-discord-other", {
    ...refusalBase,
    discordCode: "missing_access",
    apiCode: "missing_access",
  });
  await checkRefusal("refusal-discord-local-first", {
    ...refusalBase,
    message: "not_confirmed",
    discordCode: "unknown_guild",
    apiCode: "unknown_guild",
  });
  await checkRefusal("refusal-telegram-503", {
    ...refusalBase,
    telegramCode: "telegram_503",
    telegramMessage: "relay_unavailable",
    apiCode: "telegram_503",
  });
  await checkRefusal("refusal-telegram-504", {
    ...refusalBase,
    telegramCode: "telegram_504",
    telegramMessage: "timeout",
    apiCode: "telegram_504",
  });
  await checkRefusal("refusal-telegram-other", {
    ...refusalBase,
    telegramCode: "telegram_500",
    telegramMessage: "oops",
    apiCode: "telegram_500",
  });
  await checkRefusal("refusal-slack-api", { ...refusalBase, apiCode: "channel_not_found" });
  await checkRefusal("refusal-other-no-answer", { ...refusalBase, message: "boom" });
  await checkRefusal("refusal-not-error", { ...refusalBase, isError: false });
  const notReadyBase: MessagingTelegramNotReadySnapshot = {
    state: "connecting",
    failure: null,
    relayUnavailableText: "RELAY_UNAVAILABLE",
    serviceUnavailableText: "SERVICE_UNAVAILABLE",
    relayCertificateText: "RELAY_CERTIFICATE",
    relayUnreachableText: "RELAY_UNREACHABLE",
  };
  const checkNotReady = async (label: string, snapshot: MessagingTelegramNotReadySnapshot) => {
    const actual = await runCauseEffect(messagingTelegramNotReadyNative(snapshot));
    assert.equal(actual, messagingTelegramNotReadyText(snapshot), `${label} differs`);
    cases.push(label);
  };
  await checkNotReady("not-ready-signed-out", { ...notReadyBase, state: "signed_out" });
  await checkNotReady("not-ready-signed-out-refused", { ...notReadyBase, state: "signed_out", failure: "refused" });
  await checkNotReady("not-ready-no-host-certificate", { ...notReadyBase, state: "no_host", failure: "certificate" });
  await checkNotReady("not-ready-online", { ...notReadyBase, state: "online" });
  await checkNotReady("not-ready-online-certificate", { ...notReadyBase, state: "online", failure: "certificate" });
  await checkNotReady("not-ready-connecting-refused", { ...notReadyBase, failure: "refused" });
  await checkNotReady("not-ready-unavailable-refused", { ...notReadyBase, state: "unavailable", failure: "refused" });
  await checkNotReady("not-ready-connecting-certificate", { ...notReadyBase, failure: "certificate" });
  await checkNotReady("not-ready-unavailable-certificate", {
    ...notReadyBase,
    state: "unavailable",
    failure: "certificate",
  });
  await checkNotReady("not-ready-connecting-none", notReadyBase);
  await checkNotReady("not-ready-unavailable-none", { ...notReadyBase, state: "unavailable" });
  await checkNotReady("not-ready-other-failure", { ...notReadyBase, failure: "timeout" });
  const checkSectionIndex = async (label: string, names: string[], targetName: string) => {
    const actual = await runCauseEffect(messagingIntegrationsSectionIndexNative(names, targetName));
    assert.equal(actual, messagingIntegrationsSectionIndex(names, targetName), `${label} differs`);
    cases.push(label);
  };
  await checkSectionIndex("section-index-empty", [], "Integrations");
  await checkSectionIndex("section-index-first", ["Integrations", "Other"], "Integrations");
  await checkSectionIndex("section-index-middle", ["A", "Integrations", "B"], "Integrations");
  await checkSectionIndex("section-index-duplicate-first", ["X", "Integrations", "Integrations"], "Integrations");
  await checkSectionIndex("section-index-missing", ["A", "B"], "Integrations");
  await checkSectionIndex("section-index-empty-name", ["", "A"], "");
  const checkUnconfirmedNote = async (label: string, fileCount: number, skippedNames: string[]) => {
    const actual = await runCauseEffect(messagingUnconfirmedNoteNative(fileCount, skippedNames));
    assert.equal(actual, messagingUnconfirmedPostFilesNote(fileCount, skippedNames), `${label} differs`);
    cases.push(label);
  };
  await checkUnconfirmedNote("unconfirmed-note-no-files-skipped", 0, ["a.png"]);
  await checkUnconfirmedNote("unconfirmed-note-no-files", 0, []);
  await checkUnconfirmedNote("unconfirmed-note-sent", 2, []);
  await checkUnconfirmedNote("unconfirmed-note-skipped", 2, ["a.png", "b.pdf"]);
  await checkUnconfirmedNote("unconfirmed-note-one-skipped", 1, ["only.txt"]);

  const report = { ok: true, binary, cases, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
