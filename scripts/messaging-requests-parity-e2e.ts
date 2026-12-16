import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect } from "effect";
import catalog from "../native/openbot-native/messages.json";
import { messagingRequest, messagingTranslationsNative } from "../src/backend/messaging/messaging-catalog";
import { nativeStringFilter } from "../src/backend/native-request";

const out = resolve(import.meta.dirname, "../.openbot-build/messaging-requests-parity-e2e");
const assemble = nativeStringFilter("openbot_native_messaging_catalog_v1");
const digest = createHash("sha256").update(JSON.stringify(catalog)).digest("hex");
const constants = { prefix: "example", textLimit: 2000, limit: 100, linkPattern: "link" };
const fixtures: [Parameters<typeof messagingRequest>[0], string, string][] = [
  ["apiCall", "", "token origin method params rateLimitRetries"],
  ["identify", "auth.test", "token origin requiredScopes rateLimitRetries"],
  ["downloadFile", "files.download", "token origin url destination maxBytes"],
  ["uploadBytes", "files.upload", "origin url bytesBase64 mimeType"],
  ["readHistory", "conversations.replies", "token origin botUserId channelId threadKey afterId beforeId"],
  ["readRecent", "conversations.history", "token origin botUserId channelId threadKey limit"],
  ["readPlaces", "users.conversations", "token origin"],
  ["readPlace", "conversations.info", "token origin placeId"],
  ["readJoinPublicPlaces", "conversations.list", "token origin"],
  ["writePost", "chat.postMessage", "token origin channelId threadId text buttons actionIds"],
  ["writeEdit", "chat.update", "token origin channelId threadId messageId text buttons actionIds"],
  ["writeRemove", "chat.delete", "token origin channelId messageId"],
  ["writePostPrivate", "chat.postEphemeral", "token origin channelId threadId userId text"],
  ["writeReact", "reactions.add", "token origin channelId messageId reaction on"],
  ["writeAddEmoji", "reactions.add", "token origin channelId messageId emoji"],
  ["writePostAnswer", "chat.postMessage", "token origin channelId threadId markdown replaceMessageId"],
  ["writeUpload", "files.completeUploadExternal", "token origin channelId threadId files"],
  ["lookupAuthorName", "users.info", "token origin userId"],
  ["postPlan", "", "guildId channelId threadId text buttons embeds prefix textLimit"],
  ["editPlan", "", "guildId channelId messageId text buttons prefix textLimit"],
  ["deletePlan", "", "guildId channelId messageId"],
  ["reactPlan", "", "guildId channelId messageId emoji on"],
  ["statusReactPlan", "", "guildId channelId messageId reaction on"],
  ["interactionReplyPlan", "", "guildId interactionId text textLimit"],
  ["uploadPlan", "", "guildId channelId threadId filename content"],
  ["listMessagesPlan", "", "guildId channelId after limit"],
  ["memberPlan", "", "guildId userId"],
  ["channelPlan", "", "guildId channelId"],
  ["listChannelsPlan", "", "guildId"],
  ["listRolesPlan", "", "guildId"],
];

type Translation = Parameters<ReturnType<typeof messagingTranslationsNative>>[0];
const translations: [Translation, string, string?, string?][] = [
  ["slack.inboundMessage", "payload workspaceId botUserId"],
  ["slack.inboundAction", "payload workspaceId"],
  ["slack.mentionIds", "text botUserId"],
  ["slack.plainText", "text botUserId"],
  ["slack.slackRoute", "text kind appId workspaceId botUserId"],
  ["slack.authorNameFromProfile", "payload userId"],
  ["slack.placeNameFromInfo", "payload channelId"],
  ["slack.authorLabel", "message botUserId"],
  ["slack.pingedUsers", "markdown"],
  ["slack.chunks", "text limit"],
  ["discord.inboundMessage", "message"],
  ["discord.inboundAction", "interaction prefix"],
  ["discord.mentionIds", "text"],
  ["discord.discordRoute", "kind duplicate"],
  ["discord.postAnswerStart", "hasReplace", "postAnswerStep", "start"],
  ["discord.postAnswerEdit", "success", "postAnswerStep", "editResult"],
  ["discord.refusedStep", "isApiError code possiblyPostedCodes httpPrefix"],
  ["discord.leftOutNote", "count"],
  ["discord.plainText", "text"],
  ["discord.inboundFile", "attachment"],
  ["discord.chunks", "text limit"],
  ["telegram.link", "update linkPattern"],
  ["telegram.removal", "update botId chatId"],
  ["telegram.migration", "update chatId"],
  ["telegram.placement", "target"],
  ["telegram.threadKey", "target"],
  ["telegram.plainText", "markdown"],
  ["telegram.hasMention", "markdown"],
  ["telegram.escapeHtml", "text"],
  ["telegram.history", "recent threadKey afterId beforeId nowIso"],
  ["telegram.recent", "recent threadKey limit filter"],
  ["telegram.reactPlan", "chatId messageId reaction on"],
  ["telegram.addEmojiPlan", "chatId messageId emoji"],
  ["telegram.telegramRoute", "event"],
  ["telegram.mentionIds", "text"],
  ["telegram.uploadGate", "size limit"],
  ["telegram.downloadGate", "hasFileToken fileSize maxBytes"],
  ["telegram.answerMode", "byteLength limit", "answerStep", "mode"],
  ["telegram.answerError", "isUnparsable", "answerStep", "error"],
  ["telegram.notModified", "isCallError errorCode message", "errorClassifier", "notModified"],
  ["telegram.unparsable", "isCallError errorCode message", "errorClassifier", "unparsable"],
];
const methods = [...fixtures.map(([method]) => method), ...translations.map(([name]) => name)];
assert.deepEqual(methods.toSorted(), Object.keys(catalog.requests).sort());
const samples = {
  token: "sample",
  origin: "local",
  method: "example",
  params: {},
  rateLimitRetries: 1,
  url: "sample",
  destination: "sample",
  maxBytes: 10,
  bytesBase64: "",
  mimeType: "text/plain",
  botUserId: "agent",
  channelId: "channel",
  threadKey: "thread",
  afterId: null,
  beforeId: "end",
  placeId: "place",
  threadId: null,
  buttons: [],
  actionIds: {},
  messageId: "message",
  userId: "user",
  reaction: "done",
  emoji: "x",
  markdown: "text",
  replaceMessageId: null,
  files: [],
  guildId: "guild",
  interactionId: "interaction",
  filename: "a",
  after: "after",
  prefix: "override",
  textLimit: -1,
  phase: "invalid",
  fields: { extra: "input" },
  ["__proto__"]: { injected: true },
  constructor: "ignored",
};
const prior = process.env.OPENBOT_MESSAGING_CATALOG_DISABLED;
let cases = 0;
try {
  for (const [method, api, keys] of fixtures) {
    const names = keys.split(" ");
    const raw = assemble(JSON.stringify([digest, "requestLayout", { method }]));
    assert.ok(raw, `Rust did not prepare ${method}`);
    const layout: { api: string; fields: Record<string, string> } = JSON.parse(raw);
    assert.equal(layout.api, api);
    assert.deepEqual(Object.keys(layout.fields), names);
    for (const missing of [true, false]) {
      const input = {
        ...samples,
        requiredScopes: ["read", "write"],
        extra: "ignored",
        text: "café 🧭",
        on: false,
        limit: 7,
        embeds: missing ? undefined : [],
        content: missing ? undefined : "",
        get irrelevant() {
          throw new Error("Read an unrelated field.");
        },
      };
      delete process.env.OPENBOT_MESSAGING_CATALOG_DISABLED;
      const actual = messagingRequest(method, input, constants);
      process.env.OPENBOT_MESSAGING_CATALOG_DISABLED = "1";
      const fallback = messagingRequest(method, input, constants);
      assert.deepEqual(actual, fallback, method);
      assert.equal(actual.api, api);
      assert.deepEqual(Object.keys(actual.params), names);
      assert.equal(Object.getPrototypeOf(actual.params), Object.prototype);
      if (method === "identify") assert.notEqual(actual.params.requiredScopes, input.requiredScopes);
      if (method === "postPlan") assert.equal(actual.params.embeds, input.embeds ?? null);
      if (method === "uploadPlan") assert.equal(actual.params.content, input.content ?? null);
      if (method === "listMessagesPlan") assert.equal(actual.params.limit, constants.limit);
      if (method === "readRecent") assert.equal(actual.params.limit, input.limit);
      if (names.includes("textLimit")) assert.equal(actual.params.textLimit, constants.textLimit);
      if (names.includes("prefix")) assert.equal(actual.params.prefix, constants.prefix);
      cases++;
    }
  }
  const upload = { guildId: "guild", channelId: "channel", threadId: null, filename: "file" };
  Object.setPrototypeOf(upload, { content: "not supplied", extra: "ignored" });
  for (const setting of ["0", "1"]) {
    process.env.OPENBOT_MESSAGING_CATALOG_DISABLED = setting;
    assert.equal(messagingRequest("uploadPlan", upload).params.content, null);
    cases++;
  }
  for (const [name, keys, alias, phase] of translations) {
    const names = keys.split(" ");
    const operation = alias ?? name.split(".")[1];
    const raw = assemble(JSON.stringify([digest, "requestLayout", { method: name }]));
    assert.ok(raw, `Rust did not prepare ${name}`);
    const layout: { method: string; phase: string; fields: Record<string, string> } = JSON.parse(raw);
    assert.equal(layout.method, operation);
    assert.equal(layout.phase, phase ?? "");
    assert.deepEqual(Object.keys(layout.fields), names);
    const args = names
      .filter((key) => key !== "prefix" && key !== "linkPattern")
      .map((key) => (key === "recent" || key === "possiblyPostedCodes" ? [key] : key));
    const expected = Object.fromEntries(
      names.map((key) => {
        if (key === "prefix" || key === "linkPattern") return [key, constants[key]];
        return [key, key === "recent" || key === "possiblyPostedCodes" ? [key] : key];
      }),
    );
    const bind = messagingTranslationsNative((method, params, decode) => {
      assert.equal(method, operation);
      assert.deepEqual(params, phase ? { phase, ...expected } : expected);
      const value = decode(null);
      if (value === undefined) return Effect.die(new Error("missing decode"));
      return Effect.succeed(value);
    }, constants);
    const send = bind(name, () => args);
    for (const setting of ["0", "1"]) {
      process.env.OPENBOT_MESSAGING_CATALOG_DISABLED = setting;
      assert.deepEqual(Effect.runSync(send(...args)), args);
      cases++;
    }
  }
} finally {
  if (prior === undefined) delete process.env.OPENBOT_MESSAGING_CATALOG_DISABLED;
  else process.env.OPENBOT_MESSAGING_CATALOG_DISABLED = prior;
}
assert.equal(assemble(JSON.stringify(["stale", "requestLayout", { method: "writePost" }])), null);
for (const method of ["unknown", "__proto__", "constructor", "toString"]) {
  assert.equal(assemble(JSON.stringify([digest, "requestLayout", { method }])), null);
}
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, "report.json"), JSON.stringify({ digest, methods, cases }, null, 2));
process.stdout.write(`Compared ${cases} messaging requests in Rust and TypeScript.\n`);
