import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  type DiscordInboundAttachment,
  type DiscordInboundMessage,
  decodeDiscordChannels,
  decodeDiscordHistory,
  decodeDiscordMessageId,
  decodeDiscordName,
  decodeDiscordRoles,
} from "@openbot/contracts/signal-protocol/discord-api";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";

const discordContextText = (...args: Parameters<typeof discordContextTextNative>) =>
  Effect.runSync(discordContextTextNative(...args));
const discordInboundAction = (...args: Parameters<typeof discordInboundActionNative>) =>
  Effect.runSync(discordInboundActionNative(...args));
const discordInboundMessage = (...args: Parameters<typeof discordInboundMessageNative>) =>
  Effect.runSync(discordInboundMessageNative(...args));
const discordMentionIds = (...args: Parameters<typeof discordMentionIdsNative>) =>
  Effect.runSync(discordMentionIdsNative(...args));
const discordPlainText = (...args: Parameters<typeof discordPlainTextNative>) =>
  Effect.runSync(discordPlainTextNative(...args));
const discordRouteFromKind = (...args: Parameters<typeof discordRouteNative>) =>
  Effect.runSync(discordRouteNative(...args));
const discordSortedIds = (...args: Parameters<typeof discordSortedIdsNative>) =>
  Effect.runSync(discordSortedIdsNative(...args));
const inboundFile = (...args: Parameters<typeof discordInboundFileNative>) =>
  Effect.runSync(discordInboundFileNative(...args));

import {
  type DiscordContextItem,
  type DiscordPlaceInput,
  type DiscordPlacesMap,
  discordApplyMentionNamesNative,
  discordChannelsDecodeNative,
  discordChunksNative,
  discordContextTextNative,
  discordContextTextsNative,
  discordHistoryDecodeNative,
  discordInboundActionNative,
  discordInboundFileNative,
  discordInboundFilesBatchNative,
  discordInboundMessageNative,
  discordLeftOutNoteNative,
  discordMentionIdsBatchNative,
  discordMentionIdsNative,
  discordMessageIdDecodeNative,
  discordNameDecodeNative,
  discordPlacesMapNative,
  discordPlainTextNative,
  discordPostAnswerEditNative,
  discordPostAnswerStartNative,
  discordRefusedNative,
  discordRolesDecodeNative,
  discordRouteNative,
  discordSortedIdsNative,
  resolveDiscordBinary,
} from "../src/backend/messaging/discord/discord-native";
import { chunkMarkdown } from "../src/backend/messaging/messaging-chunks";
import { withMentionNames } from "../src/backend/messaging/messaging-mentions";
export function discordOmittedPlacesText(count: number): string {
  return `This server has ${count} more places that this list leaves out: the oldest threads first. messaging_post also takes the id of a place that is not listed, such as the last number of its Discord link. messaging_history reads only listed places.`;
}

export function discordPostAnswerStartDecision(hasReplace: boolean): "edit" | "post" {
  return hasReplace ? "edit" : "post";
}

export function discordPostAnswerEditDecision(success: boolean): "keep" | "deleteAndPost" {
  return success ? "keep" : "deleteAndPost";
}

export function discordRefusedDecision(
  isApiError: boolean,
  code: string | null,
  possiblyPostedCodes: readonly string[],
  httpPrefix: string,
): boolean {
  return isApiError && code !== null && !possiblyPostedCodes.includes(code) && !code.startsWith(httpPrefix);
}

export function discordPlacesMap(channels: readonly DiscordPlaceInput[], omitted: number): DiscordPlacesMap {
  return {
    places: channels.map((channel) => ({
      id: channel.id,
      name: channel.kind === "channel" ? `#${channel.name}` : channel.name,
      kind: channel.kind,
    })),
    note: omitted > 0 ? discordOmittedPlacesText(omitted) : null,
  };
}

export function discordLeftOutNote(count: number): string {
  const messages =
    count === 1
      ? "1 message of this channel has no text or files that OpenBot can read, so it is left out."
      : `${count} messages of this channel have no text or files that OpenBot can read, so they are left out.`;
  return `${messages} Possible causes: Discord gives OpenBot the text of a message only when the message mentions OpenBot, or the message is a system message, such as a member join. A person can mention OpenBot in a message so that OpenBot can read it.`;
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/discord-translation-parity-e2e");

const attachmentA: DiscordInboundAttachment = {
  id: "F1",
  filename: "a.png",
  contentType: "image/png",
  size: 42,
  url: "https://cdn/a",
};
const attachmentB: DiscordInboundAttachment = {
  id: "F2",
  filename: "b.txt",
  contentType: null,
  size: 7,
  url: "https://cdn/b",
};

const plainMessage: DiscordInboundMessage = {
  id: "100",
  channelId: "C1",
  authorId: "U1",
  authorName: "Ann",
  authorRoleIds: ["R1", "R2"],
  content: "hi <@U2> and <@&R9> <#C9> <a:wave:123>",
  replyTo: null,
  attachments: [attachmentA, attachmentB],
  sentAt: "2026-01-01T00:00:00.000Z",
};

const replyMessage: DiscordInboundMessage = {
  ...plainMessage,
  id: "101",
  content: "reply here",
  replyTo: {
    messageId: "90",
    authorIsBot: true,
    rootId: "80",
    quote: {
      authorId: "U5",
      authorName: "Bob",
      content: "see <@U7>",
      sentAt: "2026-01-01T00:00:00.000Z",
      attachments: [attachmentB],
      embeds: ["embed text <@U8>"],
      forwarded: true,
    },
  },
};

const replyHumanMessage: DiscordInboundMessage = {
  ...replyMessage,
  id: "102",
  replyTo: {
    messageId: "90",
    authorIsBot: false,
    rootId: "80",
    quote: null,
  },
};

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const binary = resolveDiscordBinary();
  assert.ok(binary, "openbot-discord binary not found. Run cargo build for the crate first.");
  const cases: string[] = [];
  const check = async (label: string, actual: Promise<unknown>, expected: unknown) => {
    assert.deepEqual(await actual, expected, `${label} differs`);
    cases.push(label);
  };

  await check(
    "inbound-plain",
    runCauseEffect(discordInboundMessageNative(plainMessage)),
    discordInboundMessage(plainMessage),
  );
  await check(
    "inbound-reply-bot-quote",
    runCauseEffect(discordInboundMessageNative(replyMessage)),
    discordInboundMessage(replyMessage),
  );
  await check(
    "inbound-reply-human",
    runCauseEffect(discordInboundMessageNative(replyHumanMessage)),
    discordInboundMessage(replyHumanMessage),
  );

  const interaction = (customId: string) => ({
    id: "I1",
    channelId: "C1",
    messageId: "100",
    replyToId: "90",
    userId: "U9",
    customId,
  });
  for (const [label, customId] of [
    ["action-accept", "openbot:accept:tok1"],
    ["action-decline", "openbot:decline:tok1"],
    ["action-stop", "openbot:stop:tok1"],
    ["action-bad-prefix-null", "other:accept:tok1"],
    ["action-extra-part-null", "openbot:accept:tok1:extra"],
    ["action-empty-token-null", "openbot:accept:"],
  ] as const) {
    await check(
      label,
      runCauseEffect(discordInboundActionNative(interaction(customId))),
      discordInboundAction(interaction(customId)),
    );
  }

  const mentionText = "<@U1> <@!U2> <@U1> plain <@U3>";
  await check("mention-ids", runCauseEffect(discordMentionIdsNative(mentionText)), discordMentionIds(mentionText));
  const batchTexts = ["<@U1> <@U2>", "<@U2> <@U3>"];
  await check(
    "mention-ids-batch",
    runCauseEffect(discordMentionIdsBatchNative(batchTexts)),
    batchTexts.flatMap((text) => discordMentionIds(text)),
  );
  const plainInput = "<@U1> <@!U2> <@&R3> <#C4> <a:wave:123> <em:smile:999>  spaced  ";
  await check("plain-text", runCauseEffect(discordPlainTextNative(plainInput)), discordPlainText(plainInput));
  await check(
    "context-text",
    runCauseEffect(discordContextTextNative("hello", [attachmentA], ["embed <@U5>"], true)),
    discordContextText("hello", [attachmentA], ["embed <@U5>"], true),
  );
  await check(
    "context-text-forwarded-empty",
    runCauseEffect(discordContextTextNative("", [], [], true)),
    discordContextText("", [], [], true),
  );
  const contextItems: DiscordContextItem[] = [
    { content: "hi <@U1>", attachments: [attachmentA], embeds: [], forwarded: false },
    { content: "", attachments: [], embeds: [], forwarded: true },
  ];
  await check(
    "context-texts-batch",
    runCauseEffect(discordContextTextsNative(contextItems)),
    contextItems.map((item) =>
      discordContextText(discordPlainText(item.content), [...item.attachments], [...item.embeds], item.forwarded),
    ),
  );
  await check("inbound-file", runCauseEffect(discordInboundFileNative(attachmentB)), inboundFile(attachmentB));
  const fileLists = [[attachmentA], [attachmentB, attachmentA]];
  await check(
    "inbound-files-batch",
    runCauseEffect(discordInboundFilesBatchNative(fileLists)),
    fileLists.map((list) => list.map((attachment) => inboundFile(attachment))),
  );

  const checkChunks = async (label: string, text: string, limit: number) => {
    await check(label, runCauseEffect(discordChunksNative(text, limit)), chunkMarkdown(text, limit));
  };
  await checkChunks("chunks-empty", "", 20);
  await checkChunks("chunks-short", "short text", 20);
  await checkChunks("chunks-long-line", "x".repeat(5_000), 1_960);
  await checkChunks("chunks-fenced", `intro\n\`\`\`\n${"y".repeat(5_000)}\n\`\`\`\noutro`, 1_960);
  await checkChunks("chunks-fence-small-limit", "```\ncode line\n```\nafter", 20);
  await checkChunks("chunks-whitespace-current", ["   ", "   ", "   ", "   ", "   ", "xxxxxxxxxxxx"].join("\n"), 20);
  await checkChunks(
    "chunks-feff-whitespace-current",
    ["\uFEFF", "\uFEFF", "\uFEFF", "\uFEFF", "\uFEFF", "xxxxxxxxxxxx"].join("\n"),
    20,
  );
  await checkChunks("chunks-surrogate-split", `${"x".repeat(11)}😀${"y".repeat(20)}`, 20);

  const namedTexts = ["hi @U1 and @U2", "@9 unknown", "no mentions", "@U1@U2 adjacent", "@U3 dollar"];
  const mentionNameMap = new Map([
    ["U1", "Ann"],
    ["U2", "Bob"],
    ["U3", "$&x"],
  ]);
  await check(
    "apply-mention-names",
    runCauseEffect(discordApplyMentionNamesNative(namedTexts, mentionNameMap)),
    namedTexts.map((text) => withMentionNames(text, mentionNameMap)),
  );
  await check(
    "apply-mention-names-empty-map",
    runCauseEffect(discordApplyMentionNamesNative(namedTexts, new Map())),
    namedTexts.map((text) => withMentionNames(text, new Map())),
  );
  const tsNameDecode = (payload: unknown): string | null => {
    try {
      return decodeDiscordName(payload);
    } catch {
      return null;
    }
  };
  for (const [label, payload] of [
    ["name-decode-ok", { name: "Ann" }],
    ["name-decode-empty", { name: "" }],
    ["name-decode-spaces", { name: "  spaces  " }],
    ["name-decode-missing", {}],
    ["name-decode-nonstring", { name: 123 }],
    ["name-decode-string-payload", "Ann"],
    ["name-decode-null", null],
  ] as const) {
    await check(label, runCauseEffect(discordNameDecodeNative(payload)), tsNameDecode(payload));
  }
  for (const kind of ["removed", "interaction", "message", "other"]) {
    for (const duplicate of [false, true]) {
      await check(
        `route-${kind}-${duplicate}`,
        runCauseEffect(discordRouteNative(kind, duplicate)),
        discordRouteFromKind(kind, duplicate),
      );
    }
  }
  await check(
    "post-answer-start-edit",
    runCauseEffect(discordPostAnswerStartNative(true)),
    discordPostAnswerStartDecision(true),
  );
  await check(
    "post-answer-start-post",
    runCauseEffect(discordPostAnswerStartNative(false)),
    discordPostAnswerStartDecision(false),
  );
  await check(
    "post-answer-edit-keep",
    runCauseEffect(discordPostAnswerEditNative(true)),
    discordPostAnswerEditDecision(true),
  );
  await check(
    "post-answer-edit-failure",
    runCauseEffect(discordPostAnswerEditNative(false)),
    discordPostAnswerEditDecision(false),
  );
  const refusedCodes = ["unreachable", "invalid_answer", "discord_failed"];
  await check(
    "refused-unknown-code",
    runCauseEffect(discordRefusedNative(true, "channel_not_found", refusedCodes, "http_5")),
    discordRefusedDecision(true, "channel_not_found", refusedCodes, "http_5"),
  );
  await check(
    "refused-possibly-posted",
    runCauseEffect(discordRefusedNative(true, "discord_failed", refusedCodes, "http_5")),
    discordRefusedDecision(true, "discord_failed", refusedCodes, "http_5"),
  );
  await check(
    "refused-unreachable-code",
    runCauseEffect(discordRefusedNative(true, "unreachable", refusedCodes, "http_5")),
    discordRefusedDecision(true, "unreachable", refusedCodes, "http_5"),
  );
  await check(
    "refused-http-5",
    runCauseEffect(discordRefusedNative(true, "http_500", refusedCodes, "http_5")),
    discordRefusedDecision(true, "http_500", refusedCodes, "http_5"),
  );
  await check(
    "refused-not-api-error",
    runCauseEffect(discordRefusedNative(false, null, refusedCodes, "http_5")),
    discordRefusedDecision(false, null, refusedCodes, "http_5"),
  );

  const placeChannels: DiscordPlaceInput[] = [
    { id: "1", name: "general", kind: "channel" },
    { id: "2", name: "thread x", kind: "thread" },
  ];
  await check(
    "places-map-omitted",
    runCauseEffect(discordPlacesMapNative(placeChannels, 2)),
    discordPlacesMap(placeChannels, 2),
  );
  await check(
    "places-map-clean",
    runCauseEffect(discordPlacesMapNative(placeChannels, 0)),
    discordPlacesMap(placeChannels, 0),
  );
  await check(
    "places-map-one-omitted",
    runCauseEffect(discordPlacesMapNative(placeChannels, 1)),
    discordPlacesMap(placeChannels, 1),
  );
  await check("left-out-note-one", runCauseEffect(discordLeftOutNoteNative(1)), discordLeftOutNote(1));
  await check("left-out-note-many", runCauseEffect(discordLeftOutNoteNative(7)), discordLeftOutNote(7));
  const checkSortedIds = async (label: string, ids: string[]) => {
    await check(label, runCauseEffect(discordSortedIdsNative(ids)), discordSortedIds(ids));
  };
  await checkSortedIds("sorted-ids-empty", []);
  await checkSortedIds("sorted-ids-single", ["42"]);
  await checkSortedIds("sorted-ids-already", ["1", "2", "30"]);
  await checkSortedIds("sorted-ids-reversed", ["30", "2", "1"]);
  await checkSortedIds("sorted-ids-numeric-not-lexicographic", ["100", "9", "10", "2"]);
  await checkSortedIds("sorted-ids-large", ["18446744073709551616", "18446744073709551615", "9999999999999999999999"]);
  await checkSortedIds("sorted-ids-duplicates", ["5", "3", "5", "3"]);
  const tsHistoryDecode = (payload: unknown) => {
    try {
      return decodeDiscordHistory(payload);
    } catch {
      return null;
    }
  };
  const checkHistoryDecode = async (label: string, payload: unknown) => {
    await check(label, runCauseEffect(discordHistoryDecodeNative(payload)), tsHistoryDecode(payload));
  };
  const validHistoryMessage = {
    id: "123456789012345678",
    authorId: "987654321",
    authorName: "Ann",
    authorIsBot: false,
    content: "hello",
    replyToId: "111",
    sentAt: "2026-01-01T00:00:00.000Z",
    attachments: [
      { id: "1", filename: "a.png", contentType: null, size: 42, url: "https://cdn.example/a.png" },
      { id: "2", filename: "b.pdf", contentType: "application/pdf", size: 7, url: "https://cdn.example/b.pdf" },
    ],
    embeds: ["embed one"],
    forwarded: true,
  };
  await checkHistoryDecode("history-decode-valid", { messages: [validHistoryMessage] });
  await checkHistoryDecode("history-decode-minimal", {
    messages: [
      { id: "1", authorId: "2", authorName: "A", authorIsBot: true, content: "", replyToId: null, sentAt: "t" },
    ],
  });
  await checkHistoryDecode("history-decode-too-many", {
    messages: Array.from({ length: 101 }, () => validHistoryMessage),
  });
  await checkHistoryDecode("history-decode-missing-bot-flag", {
    messages: [{ ...validHistoryMessage, authorIsBot: undefined }],
  });
  await checkHistoryDecode("history-decode-bad-id", { messages: [{ ...validHistoryMessage, id: "12a3" }] });
  await checkHistoryDecode("history-decode-long-id", { messages: [{ ...validHistoryMessage, id: "1".repeat(25) }] });
  await checkHistoryDecode("history-decode-attachment-negative-size", {
    messages: [{ ...validHistoryMessage, attachments: [{ ...validHistoryMessage.attachments[0], size: -1 }] }],
  });
  await checkHistoryDecode("history-decode-attachment-fractional-size", {
    messages: [{ ...validHistoryMessage, attachments: [{ ...validHistoryMessage.attachments[0], size: 1.5 }] }],
  });
  await checkHistoryDecode("history-decode-attachment-http-url", {
    messages: [
      {
        ...validHistoryMessage,
        attachments: [{ ...validHistoryMessage.attachments[0], url: "http://cdn.example/a.png" }],
      },
    ],
  });
  await checkHistoryDecode("history-decode-attachment-bad-url", {
    messages: [{ ...validHistoryMessage, attachments: [{ ...validHistoryMessage.attachments[0], url: "not a url" }] }],
  });
  await checkHistoryDecode("history-decode-attachment-missing-content-type", {
    messages: [
      {
        ...validHistoryMessage,
        attachments: [{ id: "1", filename: "a.png", size: 42, url: "https://cdn.example/a.png" }],
      },
    ],
  });
  await checkHistoryDecode("history-decode-attachments-over-limit", {
    messages: [
      { ...validHistoryMessage, attachments: Array.from({ length: 11 }, () => validHistoryMessage.attachments[0]) },
    ],
  });
  await checkHistoryDecode("history-decode-embeds-over-limit", {
    messages: [{ ...validHistoryMessage, embeds: Array.from({ length: 11 }, () => "e") }],
  });
  await checkHistoryDecode("history-decode-embed-too-long", {
    messages: [{ ...validHistoryMessage, embeds: ["e".repeat(16_001)] }],
  });
  await checkHistoryDecode("history-decode-forwarded-nonbool", {
    messages: [{ ...validHistoryMessage, forwarded: "yes" }],
  });
  await checkHistoryDecode("history-decode-missing-messages", {});
  await checkHistoryDecode("history-decode-array-payload", []);
  const tsTry =
    <T>(decode: (value: unknown) => T) =>
    (payload: unknown): T | null => {
      try {
        return decode(payload);
      } catch {
        return null;
      }
    };
  const checkChannelsDecode = async (label: string, payload: unknown) => {
    await check(label, runCauseEffect(discordChannelsDecodeNative(payload)), tsTry(decodeDiscordChannels)(payload));
  };
  await checkChannelsDecode("channels-decode-valid", {
    channels: [
      { id: "1", name: "general", kind: "channel" },
      { id: "2", name: "thread x", kind: "thread" },
    ],
    omitted: 3,
  });
  await checkChannelsDecode("channels-decode-omitted-default", { channels: [] });
  await checkChannelsDecode("channels-decode-omitted-null", { channels: [], omitted: null });
  await checkChannelsDecode("channels-decode-omitted-fractional", { channels: [], omitted: 1.5 });
  await checkChannelsDecode("channels-decode-omitted-negative", { channels: [], omitted: -1 });
  await checkChannelsDecode("channels-decode-bad-kind", { channels: [{ id: "1", name: "v", kind: "voice" }] });
  await checkChannelsDecode("channels-decode-bad-id", { channels: [{ id: "x1", name: "g", kind: "channel" }] });
  await checkChannelsDecode("channels-decode-over-limit", {
    channels: Array.from({ length: 501 }, () => ({ id: "1", name: "g", kind: "channel" })),
  });
  await checkChannelsDecode("channels-decode-missing", {});
  const checkRolesDecode = async (label: string, payload: unknown) => {
    await check(label, runCauseEffect(discordRolesDecodeNative(payload)), tsTry(decodeDiscordRoles)(payload));
  };
  await checkRolesDecode("roles-decode-valid", { roles: [{ id: "1", name: "admin" }] });
  await checkRolesDecode("roles-decode-empty", { roles: [] });
  await checkRolesDecode("roles-decode-over-limit", {
    roles: Array.from({ length: 251 }, () => ({ id: "1", name: "r" })),
  });
  await checkRolesDecode("roles-decode-missing-name", { roles: [{ id: "1" }] });
  await checkRolesDecode("roles-decode-missing", {});
  const checkMessageIdDecode = async (label: string, payload: unknown) => {
    await check(label, runCauseEffect(discordMessageIdDecodeNative(payload)), tsTry(decodeDiscordMessageId)(payload));
  };
  await checkMessageIdDecode("message-id-decode-valid", { messageId: "123" });
  await checkMessageIdDecode("message-id-decode-missing", {});
  await checkMessageIdDecode("message-id-decode-nondigit", { messageId: "12a3" });
  await checkMessageIdDecode("message-id-decode-long", { messageId: "1".repeat(25) });
  await checkMessageIdDecode("message-id-decode-null-payload", null);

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
