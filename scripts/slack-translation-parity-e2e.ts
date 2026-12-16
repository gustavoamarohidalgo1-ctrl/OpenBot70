import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { chunkMarkdown } from "../src/backend/messaging/messaging-chunks";
import { withMentionNames } from "../src/backend/messaging/messaging-mentions";
import type { SlackLookupFailure } from "../src/backend/messaging/slack/slack-events";
import {
  omitFalseMention,
  plainTextNative,
  resolveSlackBinary,
  slackApplyMentionNamesNative,
  slackAttachedFilesTextsNative,
  slackAuthorLabelNative,
  slackAuthorNameNative,
  slackChunksNative,
  slackEntryTextsNative,
  slackInboundActionNative,
  slackMentionIdsNative,
  slackMrkdwnNative,
  slackPingedUsersNative,
  slackPlaceNameNative,
  slackRouteNative,
  slackTemporaryLookupNative,
  translate,
} from "../src/backend/messaging/slack/slack-native";
import { nativeResult } from "../src/backend/messaging/translation-replies";

const plainText = (...args: Parameters<typeof plainTextNative>) => Effect.runSync(plainTextNative(...args));
const slackAttachedFilesText = (files: unknown) =>
  Effect.runSync(slackAttachedFilesTextsNative(JSON.parse(JSON.stringify(files)) as readonly unknown[]));
const slackAuthorLabel = (...args: Parameters<typeof slackAuthorLabelNative>) =>
  Effect.runSync(slackAuthorLabelNative(...args));
const slackAuthorNameFromProfile = (...args: Parameters<typeof slackAuthorNameNative>) =>
  Effect.runSync(slackAuthorNameNative(...args));
const slackInboundAction = (...args: Parameters<typeof slackInboundActionNative>) =>
  Effect.runSync(slackInboundActionNative(...args));
const slackInboundMessage = (...args: Parameters<typeof slackInboundMessageNative>) =>
  Effect.runSync(slackInboundMessageNative(...args));
const slackIsTemporaryLookup = (...args: Parameters<typeof slackTemporaryLookupNative>) =>
  Effect.runSync(slackTemporaryLookupNative(...args));
const slackMentionIds = (...args: Parameters<typeof slackMentionIdsNative>) =>
  Effect.runSync(slackMentionIdsNative(...args));
const slackPlaceNameFromInfo = (...args: Parameters<typeof slackPlaceNameNative>) =>
  Effect.runSync(slackPlaceNameNative(...args));
const slackRouteFromText = (...args: Parameters<typeof slackRouteNative>) => Effect.runSync(slackRouteNative(...args));
const slackMrkdwn = (...args: Parameters<typeof slackMrkdwnNative>) => Effect.runSync(slackMrkdwnNative(...args));
const slackPingedUsers = (...args: Parameters<typeof slackPingedUsersNative>) =>
  Effect.runSync(slackPingedUsersNative(...args));

const slackInboundMessageNative = translate(
  "slack.inboundMessage",
  nativeResult("messagingSlackInbound", ({ message }) => message && omitFalseMention(message)),
);

const SLACK_CHUNK_CHARACTERS = 3_900;

function slackChunks(text: string, limit = SLACK_CHUNK_CHARACTERS): string[] {
  return chunkMarkdown(text, limit);
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/slack-translation-parity-e2e");

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const binary = resolveSlackBinary();
  assert.ok(binary, "openbot-slack binary not found. Run cargo build for the crate first.");
  const cases: string[] = [];
  const check = async (label: string, actual: Promise<unknown>, expected: unknown) => {
    assert.deepEqual(await actual, expected, `${label} differs`);
    cases.push(label);
  };

  const mentionPayload = {
    team_id: "T1",
    event: {
      type: "app_mention",
      channel: "C1",
      ts: "1.0",
      user: "U2",
      text: "<@UBOT> hello <@U3|x> <!subteam^S1|@eng> <#C2|general> <https://example.com|Ex> &lt;tag&gt;",
      thread_ts: "1.0",
    },
  };
  await check(
    "inbound-app-mention",
    runCauseEffect(slackInboundMessageNative(mentionPayload, "T1", "UBOT")),
    slackInboundMessage(mentionPayload, "T1", "UBOT"),
  );

  const imPayload = {
    team_id: "T1",
    event: { type: "message", channel_type: "im", channel: "D1", ts: "2.0", user: "U2", text: "hi there" },
  };
  await check(
    "inbound-im",
    runCauseEffect(slackInboundMessageNative(imPayload, "T1", "UBOT")),
    slackInboundMessage(imPayload, "T1", "UBOT"),
  );

  const threadPayload = {
    team_id: "T1",
    event: {
      type: "message",
      channel: "C1",
      ts: "2.0",
      thread_ts: "1.0",
      user: "U2",
      text: "reply text",
    },
  };
  await check(
    "inbound-thread-follow",
    runCauseEffect(slackInboundMessageNative(threadPayload, "T1", "UBOT")),
    slackInboundMessage(threadPayload, "T1", "UBOT"),
  );

  const botMentionedPayload = {
    ...threadPayload,
    event: { ...threadPayload.event, text: "see <@UBOT> this" },
  };
  await check(
    "inbound-thread-bot-mentioned-null",
    runCauseEffect(slackInboundMessageNative(botMentionedPayload, "T1", "UBOT")),
    slackInboundMessage(botMentionedPayload, "T1", "UBOT"),
  );

  const leadingOtherPayload = {
    ...threadPayload,
    event: { ...threadPayload.event, text: "<@U9> hi" },
  };
  await check(
    "inbound-thread-leading-other-null",
    runCauseEffect(slackInboundMessageNative(leadingOtherPayload, "T1", "UBOT")),
    slackInboundMessage(leadingOtherPayload, "T1", "UBOT"),
  );

  const botSenderPayload = {
    ...imPayload,
    event: { ...imPayload.event, bot_id: "B1" },
  };
  await check(
    "inbound-bot-sender-null",
    runCauseEffect(slackInboundMessageNative(botSenderPayload, "T1", "UBOT")),
    slackInboundMessage(botSenderPayload, "T1", "UBOT"),
  );

  const selfPayload = {
    ...imPayload,
    event: { ...imPayload.event, user: "UBOT" },
  };
  await check(
    "inbound-self-null",
    runCauseEffect(slackInboundMessageNative(selfPayload, "T1", "UBOT")),
    slackInboundMessage(selfPayload, "T1", "UBOT"),
  );

  const fileSharePayload = {
    team_id: "T1",
    event: {
      type: "message",
      subtype: "file_share",
      channel: "C1",
      ts: "2.0",
      thread_ts: "1.0",
      user: "U2",
      text: "see file",
      files: [
        { id: "F1", name: "a.txt", mimetype: "text/plain", size: 42, url_private_download: "https://files/a" },
        { id: "F2", url_private_download: "https://files/b" },
        { name: "no-id-or-url" },
      ],
    },
  };
  await check(
    "inbound-file-share",
    runCauseEffect(slackInboundMessageNative(fileSharePayload, "T1", "UBOT")),
    slackInboundMessage(fileSharePayload, "T1", "UBOT"),
  );

  await check(
    "inbound-wrong-team-null",
    runCauseEffect(slackInboundMessageNative(mentionPayload, "T-other", "UBOT")),
    slackInboundMessage(mentionPayload, "T-other", "UBOT"),
  );
  const changedPayload = {
    ...imPayload,
    event: { ...imPayload.event, subtype: "message_changed" },
  };
  await check(
    "inbound-subtype-null",
    runCauseEffect(slackInboundMessageNative(changedPayload, "T1", "UBOT")),
    slackInboundMessage(changedPayload, "T1", "UBOT"),
  );

  const actionPayload = (actionId: string) => ({
    type: "block_actions",
    team: { id: "T1" },
    user: { id: "U9" },
    channel: { id: "C1" },
    message: { ts: "5.0", thread_ts: "5.0" },
    actions: [{ action_id: actionId, value: "tok1" }],
  });
  for (const [label, actionId] of [
    ["action-accept", "openbot_accept"],
    ["action-decline", "openbot_decline"],
    ["action-stop", "openbot_stop"],
    ["action-unknown-null", "openbot_other"],
  ] as const) {
    await check(
      label,
      runCauseEffect(slackInboundActionNative(actionPayload(actionId), "T1")),
      slackInboundAction(actionPayload(actionId), "T1"),
    );
  }

  const plainInput =
    "<@UBOT> hi <@U2|bob> <!subteam^S1> <!here> <#C2|gen> <mailto:a@b.c|a@b.c> <mailto:x@y.z> <https://x.y|Label> <https://bare.z> &amp;lt;";
  await check("plain-text", runCauseEffect(plainTextNative(plainInput, "UBOT")), plainText(plainInput, "UBOT"));
  const mentionText = "<@U1> <@U2|x> <@U1> <@UBOT> plain";
  await check(
    "mention-ids",
    runCauseEffect(slackMentionIdsNative(mentionText, "UBOT")),
    slackMentionIds(mentionText, "UBOT"),
  );

  const entryTexts = ["<@UBOT> hello <@U2>", "plain words", "<@U3|x> <#C1|gen> <!here>", ""];
  await check("entry-texts-batch", runCauseEffect(slackEntryTextsNative(entryTexts, "UBOT")), {
    plainTexts: entryTexts.map((text) => plainText(text, "UBOT")),
    mentionIds: entryTexts.map((text) => slackMentionIds(text, "UBOT")),
  });
  await check("entry-texts-empty", runCauseEffect(slackEntryTextsNative([], "UBOT")), {
    plainTexts: [],
    mentionIds: [],
  });
  const namedTexts = ["hi @U1 and @U2", "@U9 unknown", "no mentions", "@U1@U2 adjacent", "@U3 dollar"];
  const mentionNameMap = new Map([
    ["U1", "Ann"],
    ["U2", "Bob"],
    ["U3", "$&x"],
  ]);
  await check(
    "apply-mention-names",
    runCauseEffect(slackApplyMentionNamesNative(namedTexts, mentionNameMap)),
    namedTexts.map((text) => withMentionNames(text, mentionNameMap)),
  );
  await check(
    "apply-mention-names-empty-map",
    runCauseEffect(slackApplyMentionNamesNative(namedTexts, new Map())),
    namedTexts.map((text) => withMentionNames(text, new Map())),
  );
  const checkAuthorName = async (label: string, payload: DynamicRecord, userId: string) => {
    await check(
      label,
      runCauseEffect(slackAuthorNameNative(payload, userId)),
      slackAuthorNameFromProfile(payload, userId),
    );
  };
  await checkAuthorName(
    "author-name-display",
    { user: { profile: { display_name: "  Ada  ", real_name: "Ada L" }, real_name: "X", name: "y" } },
    "U1",
  );
  await checkAuthorName(
    "author-name-profile-real",
    { user: { profile: { display_name: "   ", real_name: "  Ada L " }, real_name: "X" } },
    "U1",
  );
  await checkAuthorName("author-name-user-real", { user: { real_name: "User Real", name: "y" } }, "U1");
  await checkAuthorName("author-name-user-name", { user: { name: "handle" } }, "U1");
  await checkAuthorName(
    "author-name-nonstring-skip",
    { user: { profile: { display_name: 123 }, name: "handle" } },
    "U1",
  );
  await checkAuthorName("author-name-fallback-id", { user: { profile: {} } }, "U1");
  await checkAuthorName("author-name-user-not-record", { user: "nope" }, "U1");
  const checkPlaceName = async (label: string, payload: DynamicRecord, channelId: string) => {
    await check(
      label,
      runCauseEffect(slackPlaceNameNative(payload, channelId)),
      slackPlaceNameFromInfo(payload, channelId),
    );
  };
  await checkPlaceName("place-name-channel", { channel: { name: "general" } }, "C1");
  await checkPlaceName("place-name-empty", { channel: { name: "" } }, "C1");
  await checkPlaceName("place-name-nonstring", { channel: { name: 5 } }, "C1");
  await checkPlaceName("place-name-missing", {}, "C1");
  const checkAuthorLabel = async (label: string, message: DynamicRecord) => {
    await check(label, runCauseEffect(slackAuthorLabelNative(message, "UBOT")), slackAuthorLabel(message, "UBOT"));
  };
  await checkAuthorLabel("author-label-self", { user: "UBOT" });
  await checkAuthorLabel("author-label-bot-username", { user: "U1", bot_id: "B1", username: "Rob" });
  await checkAuthorLabel("author-label-bot-profile", { user: "U1", bot_id: "B1", bot_profile: { name: "Prof" } });
  await checkAuthorLabel("author-label-bot-null-id", { user: "U1", bot_id: null });
  await checkAuthorLabel("author-label-no-user-username", { username: "Anon" });
  await checkAuthorLabel("author-label-nonstring-user", { user: 123 });
  await checkAuthorLabel("author-label-normal-user", { user: "U2" });
  const checkTemporary = async (label: string, failure: SlackLookupFailure) => {
    await check(label, runCauseEffect(slackTemporaryLookupNative(failure)), slackIsTemporaryLookup(failure));
  };
  await checkTemporary("temporary-connection", { kind: "connection", code: null });
  await checkTemporary("temporary-api-http", { kind: "api", code: "http_500" });
  await checkTemporary("temporary-api-http-429", { kind: "api", code: "http_429" });
  for (const code of ["ratelimited", "internal_error", "fatal_error", "service_unavailable", "request_timeout"]) {
    await checkTemporary(`temporary-api-${code}`, { kind: "api", code });
  }
  await checkTemporary("temporary-api-permanent", { kind: "api", code: "channel_not_found" });
  await checkTemporary("temporary-api-no-code", { kind: "api", code: null });
  await checkTemporary("temporary-other", { kind: "other", code: null });
  const attachedLists: unknown[] = [
    undefined,
    "not-an-array",
    [],
    [{ name: "report.pdf" }],
    [{ name: "  spaced name  " }],
    [{ name: "line1\r\nline2\nline3" }],
    [{ name: "", title: "Title Wins" }],
    [{ name: "   ", title: "  ", id: "F9" }],
    [{ name: 42, title: null, id: "F10" }],
    [{ other: "x" }],
    ["not-a-record", { id: "F11" }],
    [{ name: "\uFEFFFEFF" }],
  ];
  await check(
    "attached-files-batch",
    runCauseEffect(slackAttachedFilesTextsNative(attachedLists)),
    attachedLists.map((files) => slackAttachedFilesText(files)),
  );
  const emptyAttached: string[] = [];
  await check("attached-files-empty", runCauseEffect(slackAttachedFilesTextsNative([])), emptyAttached);

  const renderInput =
    "# Title\n**bold** and *it* and ~~gone~~ [link](https://x.y) `code **not bold**`\n> quote\n- item one\n```ts\n**raw**\n```\nafter";
  await check("mrkdwn-render", runCauseEffect(slackMrkdwnNative(renderInput)), slackMrkdwn(renderInput));
  const mentionRender = "hi <@U123> and <@U99|bob> and **<@U123>**";
  await check(
    "mrkdwn-mentions",
    runCauseEffect(slackMrkdwnNative(mentionRender, true)),
    slackMrkdwn(mentionRender, true),
  );
  await check("pinged-users", runCauseEffect(slackPingedUsersNative(mentionRender)), slackPingedUsers(mentionRender));

  await check("chunks-short", runCauseEffect(slackChunksNative("short text")), slackChunks("short text"));
  const longLine = "x".repeat(5_000);
  await check("chunks-long-line", runCauseEffect(slackChunksNative(longLine)), slackChunks(longLine));
  const fenced = `intro\n\`\`\`\n${"y".repeat(5_000)}\n\`\`\`\noutro`;
  await check("chunks-fenced", runCauseEffect(slackChunksNative(fenced)), slackChunks(fenced));
  await check("chunks-empty", runCauseEffect(slackChunksNative("")), slackChunks(""));
  const whitespaceCurrent = ["   ", "   ", "   ", "   ", "   ", "xxxxxxxxxxxx"].join("\n");
  await check(
    "chunks-whitespace-current",
    runCauseEffect(slackChunksNative(whitespaceCurrent, 20)),
    slackChunks(whitespaceCurrent, 20),
  );
  const feffCurrent = ["\uFEFF", "\uFEFF", "\uFEFF", "\uFEFF", "\uFEFF", "xxxxxxxxxxxx"].join("\n");
  await check(
    "chunks-feff-whitespace-current",
    runCauseEffect(slackChunksNative(feffCurrent, 20)),
    slackChunks(feffCurrent, 20),
  );
  const surrogateSplit = `${"x".repeat(11)}😀${"y".repeat(20)}`;
  await check(
    "chunks-surrogate-split",
    runCauseEffect(slackChunksNative(surrogateSplit, 20)),
    slackChunks(surrogateSplit, 20),
  );

  const checkRoute = async (label: string, text: string, kind: "events" | "interactivity") => {
    await check(
      label,
      runCauseEffect(slackRouteNative(text, kind, "A1", "T1", "UBOT")),
      slackRouteFromText(text, kind, "A1", "T1", "UBOT"),
    );
  };
  const routeBody = (body: unknown) => JSON.stringify(body);
  const mentionEvent = {
    type: "app_mention",
    channel: "C1",
    ts: "1.0",
    user: "U2",
    text: "<@UBOT> hello <@U3|x>",
  };
  await checkRoute("route-events-bad-json", "not json", "events");
  await checkRoute("route-events-not-callback", routeBody({ type: "url_verification", challenge: "x" }), "events");
  await checkRoute(
    "route-events-wrong-app",
    routeBody({ type: "event_callback", api_app_id: "A9", event_id: "ev-wrong", event: mentionEvent }),
    "events",
  );
  await checkRoute(
    "route-events-missing-app",
    routeBody({ type: "event_callback", event_id: "ev-missing", team_id: "T1", event: mentionEvent }),
    "events",
  );
  await checkRoute(
    "route-events-mention",
    routeBody({ type: "event_callback", api_app_id: "A1", event_id: "ev-2", team_id: "T1", event: mentionEvent }),
    "events",
  );
  await checkRoute(
    "route-events-app-uninstalled",
    routeBody({
      type: "event_callback",
      api_app_id: "A1",
      event_id: "ev-3",
      event: { type: "app_uninstalled" },
    }),
    "events",
  );
  await checkRoute(
    "route-events-tokens-revoked",
    routeBody({
      type: "event_callback",
      api_app_id: "A1",
      event_id: "ev-4",
      event: { type: "tokens_revoked" },
    }),
    "events",
  );
  await checkRoute(
    "route-events-channel-created",
    routeBody({
      type: "event_callback",
      api_app_id: "A1",
      event_id: "ev-5",
      event: { type: "channel_created", channel: { id: "C9" } },
    }),
    "events",
  );
  await checkRoute(
    "route-events-channel-created-no-id",
    routeBody({
      type: "event_callback",
      api_app_id: "A1",
      event_id: "ev-6",
      event: { type: "channel_created", channel: {} },
    }),
    "events",
  );
  await checkRoute(
    "route-events-bot-sender",
    routeBody({
      type: "event_callback",
      api_app_id: "A1",
      event_id: "ev-7",
      team_id: "T1",
      event: { ...mentionEvent, bot_id: "B1" },
    }),
    "events",
  );
  const routeActionPayload = (extra: { api_app_id?: string | null }) =>
    `payload=${encodeURIComponent(
      JSON.stringify({
        type: "block_actions",
        team: { id: "T1" },
        user: { id: "U9" },
        channel: { id: "C1" },
        message: { ts: "5.0", thread_ts: "5.0" },
        actions: [{ action_id: "openbot_accept", value: "tok1" }],
        ...extra,
      }),
    )}`;
  await checkRoute("route-interactivity-missing-payload", "foo=bar", "interactivity");
  await checkRoute("route-interactivity-bad-json", "payload=notjson", "interactivity");
  await checkRoute("route-interactivity-wrong-app", routeActionPayload({ api_app_id: "A9" }), "interactivity");
  await checkRoute("route-interactivity-null-app", routeActionPayload({ api_app_id: null }), "interactivity");
  await checkRoute("route-interactivity-accept", routeActionPayload({ api_app_id: "A1" }), "interactivity");
  await checkRoute("route-interactivity-no-app-id", routeActionPayload({}), "interactivity");
  await checkRoute(
    "route-interactivity-unknown-action",
    `payload=${encodeURIComponent(
      JSON.stringify({
        type: "block_actions",
        api_app_id: "A1",
        team: { id: "T1" },
        user: { id: "U9" },
        channel: { id: "C1" },
        message: { ts: "5.0" },
        actions: [{ action_id: "other_thing", value: "tok1" }],
      }),
    )}`,
    "interactivity",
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
