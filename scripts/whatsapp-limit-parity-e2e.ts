import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  SELF_CHAT_KEPT_MS,
  SELF_CHAT_LIMITS,
  SELF_CHAT_PAUSE_MS,
  SELF_CHAT_SPAN_MS,
  type SelfChatLimitInput,
  type SelfChatLimitOutcome,
  WhatsAppSelfChatLimit,
} from "../src/backend/messaging/whatsapp/whatsapp-loop-guard";
import { selfChatLimitNative } from "../src/backend/messaging/whatsapp/whatsapp-loop-guard-native";
import {
  resolveWhatsAppBinary,
  whatsAppContactsTextNative,
  whatsAppContextKindNative,
  whatsAppDedupKeyNative,
  whatsAppDirectionsNative,
  whatsAppEveryMessageNative,
  whatsAppExtensionNative,
  whatsAppFirstCopyIdNative,
  whatsAppIsReadOnlyChatNative,
  whatsAppMaskedNumberNative,
  whatsAppMentionNumbersNative,
  whatsAppMessageTextNative,
  whatsAppNumberFormsNative,
  whatsAppQuoteIdNative,
  whatsAppSavedChangeNative,
  whatsAppSavedNamePartNative,
  whatsAppSelfChatLimitNative,
  whatsAppSenderDecisionNative,
  whatsAppTextNative,
  whatsAppThreadKeyNative,
  whatsAppWithMentionsNative,
} from "../src/backend/messaging/whatsapp/whatsapp-native";
import {
  type WhatsAppContactInput,
  type WhatsAppMessageTextFields,
  whatsAppContactsText,
  whatsAppMaskedNumber,
  whatsAppMessageText,
  whatsAppThreadKeyOf,
} from "../src/backend/messaging/whatsapp/whatsapp-render";
import {
  answersEveryMessage,
  isReadOnlyChat,
  type SenderFacts,
  type WhatsAppSenderRules,
  whatsAppNumberForms,
} from "../src/backend/messaging/whatsapp/whatsapp-senders";

function selfChatLimitDecision(input: SelfChatLimitInput): SelfChatLimitOutcome {
  const native = selfChatLimitNative(input);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const whatsAppContextKind = (...args: Parameters<typeof whatsAppContextKindNative>) =>
  Effect.runSync(whatsAppContextKindNative(...args));
const whatsAppDedupKeyOf = (...args: Parameters<typeof whatsAppDedupKeyNative>) =>
  Effect.runSync(whatsAppDedupKeyNative(...args));
const whatsAppDirections = (...args: Parameters<typeof whatsAppDirectionsNative>) =>
  Effect.runSync(whatsAppDirectionsNative(...args));
const whatsAppExtension = (...args: Parameters<typeof whatsAppExtensionNative>) =>
  Effect.runSync(whatsAppExtensionNative(...args));
const whatsAppFirstCopyId = (...args: Parameters<typeof whatsAppFirstCopyIdNative>) =>
  Effect.runSync(whatsAppFirstCopyIdNative(...args));
const whatsAppMentionNumbers = (...args: Parameters<typeof whatsAppMentionNumbersNative>) =>
  Effect.runSync(whatsAppMentionNumbersNative(...args));
const whatsAppQuoteIdOf = (...args: Parameters<typeof whatsAppQuoteIdNative>) =>
  Effect.runSync(whatsAppQuoteIdNative(...args));
const whatsAppSavedChange = (...args: Parameters<typeof whatsAppSavedChangeNative>) =>
  Effect.runSync(whatsAppSavedChangeNative(...args));
const whatsAppSavedNamePart = (...args: Parameters<typeof whatsAppSavedNamePartNative>) =>
  Effect.runSync(whatsAppSavedNamePartNative(...args));
const whatsAppText = (...args: Parameters<typeof whatsAppTextNative>) => Effect.runSync(whatsAppTextNative(...args));
const whatsAppWithMentions = (...args: Parameters<typeof whatsAppWithMentionsNative>) =>
  Effect.runSync(whatsAppWithMentionsNative(...args));
const senderDecision = (...args: Parameters<typeof whatsAppSenderDecisionNative>) =>
  Effect.runSync(whatsAppSenderDecisionNative(...args));

const OUT = resolve(import.meta.dirname, "../.openbot-build/whatsapp-limit-parity-e2e");
const REPORT = join(OUT, "report.json");

const AT = 100_000_000_000;
const SPAN = AT / SELF_CHAT_SPAN_MS;

function makeInput(overrides: Partial<SelfChatLimitInput>): SelfChatLimitInput {
  return {
    at: AT,
    isCancel: false,
    spans: [],
    pausedUntil: 0,
    spanMs: SELF_CHAT_SPAN_MS,
    keptMs: SELF_CHAT_KEPT_MS,
    pauseMs: SELF_CHAT_PAUSE_MS,
    windows: SELF_CHAT_LIMITS.map((window) => [window.windowMs, window.maxSpans] as const),
    ...overrides,
  };
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const binary = resolveWhatsAppBinary();
  assert.ok(binary, "openbot-whatsapp binary not found. Run cargo build for the crate first.");
  const cases: string[] = [];
  const check = async (label: string, actual: Promise<unknown>, expected: unknown) => {
    assert.deepEqual(await actual, expected, `${label} differs`);
    cases.push(label);
  };
  const checkDecision = async (label: string, input: SelfChatLimitInput) => {
    await check(label, runCauseEffect(whatsAppSelfChatLimitNative(input)), selfChatLimitDecision(input));
  };
  const checkClass = (label: string, input: SelfChatLimitInput, text: string) => {
    const state = new WhatsAppSelfChatLimit();
    state.restore(input.spans, input.pausedUntil);
    const action = state.check(input.at, text);
    assert.deepEqual({ action, ...state.snapshot() }, selfChatLimitDecision(input), `${label} class differs`);
    cases.push(label);
  };

  const cancel = makeInput({ isCancel: true, spans: [SPAN - 1], pausedUntil: AT + 60_000 });
  await checkDecision("limit-cancel", cancel);
  checkClass("limit-cancel-class", cancel, "stop");

  const paused = makeInput({ spans: [SPAN], pausedUntil: AT + 1 });
  await checkDecision("limit-paused", paused);
  checkClass("limit-paused-class", paused, "hello");

  const prune = makeInput({ spans: [SPAN - 2160, SPAN - 2159, SPAN - 1] });
  await checkDecision("limit-prune-allow", prune);
  checkClass("limit-prune-allow-class", prune, "hello");

  const dedup = makeInput({ spans: [SPAN, SPAN - 1] });
  await checkDecision("limit-dedup-current-span", dedup);
  checkClass("limit-dedup-current-span-class", dedup, "hello");

  const atLimit = makeInput({ spans: Array.from({ length: 29 }, (_, index) => SPAN - 29 + index) });
  await checkDecision("limit-at-limit-allow", atLimit);
  checkClass("limit-at-limit-allow-class", atLimit, "hello");

  const overLimit = makeInput({ spans: Array.from({ length: 30 }, (_, index) => SPAN - 30 + index) });
  await checkDecision("limit-over-limit-pause", overLimit);
  checkClass("limit-over-limit-pause-class", overLimit, "hello");

  const boundary = makeInput({
    spans: [SPAN - 60, ...Array.from({ length: 29 }, (_, index) => SPAN - 29 + index)],
  });
  await checkDecision("limit-window-boundary", boundary);
  checkClass("limit-window-boundary-class", boundary, "hello");

  const expiry = makeInput({ pausedUntil: AT });
  await checkDecision("limit-pause-expiry", expiry);
  checkClass("limit-pause-expiry-class", expiry, "hello");

  const checkText = async (label: string, markdown: string) => {
    await check(label, runCauseEffect(whatsAppTextNative(markdown)), whatsAppText(markdown));
  };
  await checkText("text-plain", "hello world");
  await checkText("text-headings", "# Title\n## Subtitle");
  await checkText("text-deep-heading", "####### seven");
  await checkText("text-heading-bullet", "# * item");
  await checkText("text-bullets", "* one\n+ two\n  * three");
  await checkText("text-bold-italic-strike", "**bold** and *ital* and ~~gone~~ and __strong__");
  await checkText(
    "text-links",
    "[label](https://x.dev/a) and [https://x.dev/a](https://x.dev/a) and ![alt](https://x.dev/i.png)",
  );
  await checkText("text-code-span", "use `a *b* [x](y)` raw");
  await checkText("text-fence-info", "```ts\nconst x = **raw**;\n```\nafter **bold**");
  await checkText("text-italic-boundaries", "a*b* c *d* e * f *g*2 h");
  await checkText("text-incomplete-placeholder", "mark here end");
  await checkText("text-unicode", "héllo 🌍 **café**");
  await checkText("text-bold-unclosed", "**open and *semi");
  await checkText("text-empty-link", "[a]() and [](https://x.dev)");
  await checkText("text-heading-seven-hashes", "####### Not a heading");
  await checkText("text-heading-indented", "   # Inside\n    # Outside");
  await checkText("text-heading-inline-bold", "# Title **bold** end");
  await checkText("text-bullets-variants", "- one\n* two\n+ three\n1. numbered");
  await checkText("text-bold-italic-strike-under", "**bold** and *it* and ~~gone~~ and __b2__ and _under_");
  await checkText("text-multiple-bold", "**a** mid **b**");
  await checkText(
    "text-links-hosts",
    "[label](https://example.com) ![alt](https://i.example/x.png) [https://same.example](https://same.example)",
  );
  await checkText("text-link-with-title", '[x](https://e.example "title")');
  await checkText("text-code-span-bold", "`code **raw**` plain **bold**");
  await checkText("text-code-span-link", "`[x](https://e.example)`");
  await checkText("text-fence-info-string", '```ts\nconst x = "**raw**";\n```\nafter');
  await checkText("text-fence-unclosed", "before\n```\n**raw**");
  await checkText("text-italic-boundaries-spaced", "a *it* b word*no* end * spaced *");
  await checkText("text-italic-before-word", "*it*word");
  await checkText("text-incomplete-bold", "**open and ~~open");
  await checkText("text-placeholder-char", "a\uE00Fb and **c**");
  await checkText("text-unicode-astral", "héllo 😀 **café** \\nplain");
  const checkMentions = async (label: string, text: string) => {
    await check(label, runCauseEffect(whatsAppMentionNumbersNative(text)), whatsAppMentionNumbers(text));
  };
  await checkMentions("mention-plain", "hi @12345 there");
  await checkMentions("mention-dedup-order", "@12345 @67890 @12345");
  await checkMentions("mention-too-short", "@1234");
  await checkMentions("mention-twenty-digits", "@12345678901234567890 done");
  await checkMentions("mention-twenty-one-digits", "@123456789012345678901 done");
  await checkMentions("mention-letter-after", "@12345a");
  await checkMentions("mention-underscore-after", "@12345_");
  await checkMentions("mention-underscore-before", "_@12345");
  await checkMentions("mention-email-like", "a@12345.com");
  await checkMentions("mention-double-at", "@@12345");
  await checkMentions("mention-paren-before", "(@12345)");
  await checkMentions("mention-in-fence", "```\n@12345\n``` @67890");
  await checkMentions("mention-unclosed-fence", "``` @12345");
  await checkMentions("mention-in-code-span", "`@12345` @67890");
  await checkMentions("mention-code-join", "@12`x`34567");
  await checkMentions("mention-fence-join", "@12```x```34567");
  await checkMentions("mention-code-span-newline", "`@12345\nmore` @67890");
  await checkMentions("mention-unicode-before", "é@12345 😀@67890");

  const makeRules = (overrides: Partial<WhatsAppSenderRules> = {}): WhatsAppSenderRules => ({
    ownNumber: false,
    contacts: new Map([["5511987654321", "Ann"]]),
    groups: new Set(["g1@g.us"]),
    readOnly: new Set(["ro@g.us"]),
    everyMessage: new Set(["em@g.us", "ro@g.us"]),
    ...overrides,
  });
  const makeFacts = (overrides: Partial<SenderFacts> = {}): SenderFacts => ({
    isGroup: false,
    chatJid: "5511987654321@s.whatsapp.net",
    authorNumber: "5511987654321",
    contactNumber: "5511987654321",
    isSelfChat: false,
    fromMe: false,
    ...overrides,
  });
  const checkSender = async (label: string, rules: WhatsAppSenderRules, facts: SenderFacts) => {
    await check(label, runCauseEffect(whatsAppSenderDecisionNative(rules, facts)), senderDecision(rules, facts));
  };
  await checkSender(
    "sender-self-chat",
    makeRules(),
    makeFacts({ isSelfChat: true, authorNumber: null, contactNumber: null }),
  );
  await checkSender(
    "sender-group-allowed",
    makeRules(),
    makeFacts({ isGroup: true, chatJid: "g1@g.us", authorNumber: "999", contactNumber: null }),
  );
  await checkSender(
    "sender-group-readonly",
    makeRules({ groups: new Set(["g1@g.us"]), readOnly: new Set(["g1@g.us"]) }),
    makeFacts({ isGroup: true, chatJid: "g1@g.us", authorNumber: "999", contactNumber: null }),
  );
  await checkSender(
    "sender-group-not-allowed",
    makeRules(),
    makeFacts({ isGroup: true, chatJid: "other@g.us", authorNumber: "999", contactNumber: null }),
  );
  await checkSender(
    "sender-fromme-group-save",
    makeRules(),
    makeFacts({ isGroup: true, chatJid: "g1@g.us", authorNumber: null, contactNumber: null, fromMe: true }),
  );
  await checkSender(
    "sender-fromme-group-ignore",
    makeRules(),
    makeFacts({ isGroup: true, chatJid: "other@g.us", authorNumber: null, contactNumber: null, fromMe: true }),
  );
  await checkSender(
    "sender-fromme-contact-save",
    makeRules(),
    makeFacts({ contactNumber: "551187654321", authorNumber: null, fromMe: true }),
  );
  await checkSender(
    "sender-fromme-contact-ignore",
    makeRules(),
    makeFacts({ contactNumber: "999", authorNumber: null, fromMe: true }),
  );
  await checkSender("sender-contact-allow", makeRules(), makeFacts({}));
  await checkSender(
    "sender-contact-readonly-save",
    makeRules({ readOnly: new Set(["5511987654321"]) }),
    makeFacts({ authorNumber: "551187654321", contactNumber: "551187654321" }),
  );
  await checkSender(
    "sender-unknown-pair",
    makeRules(),
    makeFacts({ authorNumber: "9999999", contactNumber: "9999999" }),
  );
  await checkSender(
    "sender-unknown-own-ignore",
    makeRules({ ownNumber: true }),
    makeFacts({ authorNumber: "9999999", contactNumber: "9999999" }),
  );
  await checkSender("sender-no-author-ignore", makeRules(), makeFacts({ authorNumber: null, contactNumber: null }));
  await checkSender(
    "sender-no-author-own-ignore",
    makeRules({ ownNumber: true }),
    makeFacts({ authorNumber: null, contactNumber: null }),
  );

  await check(
    "number-forms-brazil-nine",
    runCauseEffect(whatsAppNumberFormsNative("5511987654321")),
    whatsAppNumberForms("5511987654321"),
  );
  await check(
    "number-forms-brazil-no-nine",
    runCauseEffect(whatsAppNumberFormsNative("551187654321")),
    whatsAppNumberForms("551187654321"),
  );
  await check(
    "number-forms-mexico-one",
    runCauseEffect(whatsAppNumberFormsNative("5215551234567")),
    whatsAppNumberForms("5215551234567"),
  );
  await check(
    "number-forms-mexico-no-one",
    runCauseEffect(whatsAppNumberFormsNative("525551234567")),
    whatsAppNumberForms("525551234567"),
  );
  await check(
    "number-forms-other",
    runCauseEffect(whatsAppNumberFormsNative("14155552671")),
    whatsAppNumberForms("14155552671"),
  );
  await check(
    "number-forms-brazil-short",
    runCauseEffect(whatsAppNumberFormsNative("5512345678")),
    whatsAppNumberForms("5512345678"),
  );
  await check(
    "number-forms-brazil-bad-area",
    runCauseEffect(whatsAppNumberFormsNative("5501987654321")),
    whatsAppNumberForms("5501987654321"),
  );

  await check(
    "every-message-yes",
    runCauseEffect(whatsAppEveryMessageNative(makeRules(), "em@g.us")),
    answersEveryMessage(makeRules(), "em@g.us"),
  );
  await check(
    "every-message-readonly",
    runCauseEffect(whatsAppEveryMessageNative(makeRules(), "ro@g.us")),
    answersEveryMessage(makeRules(), "ro@g.us"),
  );
  await check(
    "every-message-no",
    runCauseEffect(whatsAppEveryMessageNative(makeRules(), "other@g.us")),
    answersEveryMessage(makeRules(), "other@g.us"),
  );

  await check(
    "readonly-group",
    runCauseEffect(whatsAppIsReadOnlyChatNative(makeRules(), "ro@g.us")),
    isReadOnlyChat(makeRules(), "ro@g.us"),
  );
  await check(
    "readonly-group-no",
    runCauseEffect(whatsAppIsReadOnlyChatNative(makeRules(), "g1@g.us")),
    isReadOnlyChat(makeRules(), "g1@g.us"),
  );
  await check(
    "readonly-contact-form",
    runCauseEffect(
      whatsAppIsReadOnlyChatNative(makeRules({ readOnly: new Set(["5511987654321"]) }), "551187654321@s.whatsapp.net"),
    ),
    isReadOnlyChat(makeRules({ readOnly: new Set(["5511987654321"]) }), "551187654321@s.whatsapp.net"),
  );
  await check(
    "readonly-device-suffix",
    runCauseEffect(
      whatsAppIsReadOnlyChatNative(
        makeRules({ readOnly: new Set(["5511987654321"]) }),
        "5511987654321:5@s.whatsapp.net",
      ),
    ),
    isReadOnlyChat(makeRules({ readOnly: new Set(["5511987654321"]) }), "5511987654321:5@s.whatsapp.net"),
  );
  await check(
    "readonly-unknown",
    runCauseEffect(whatsAppIsReadOnlyChatNative(makeRules(), "999@s.whatsapp.net")),
    isReadOnlyChat(makeRules(), "999@s.whatsapp.net"),
  );

  const textFields = (overrides: Partial<WhatsAppMessageTextFields>): WhatsAppMessageTextFields => ({
    conversation: null,
    extendedText: null,
    imageCaption: null,
    videoCaption: null,
    documentCaption: null,
    contactsText: "[Contact]",
    ...overrides,
  });
  await check(
    "message-text-conversation-wins",
    runCauseEffect(whatsAppMessageTextNative(textFields({ conversation: " hi ", extendedText: "ext" }))),
    whatsAppMessageText(textFields({ conversation: " hi ", extendedText: "ext" })),
  );
  await check(
    "message-text-empty-conversation-wins",
    runCauseEffect(whatsAppMessageTextNative(textFields({ conversation: "", extendedText: "ext" }))),
    whatsAppMessageText(textFields({ conversation: "", extendedText: "ext" })),
  );
  await check(
    "message-text-extended-fallback",
    runCauseEffect(whatsAppMessageTextNative(textFields({ extendedText: " ext " }))),
    whatsAppMessageText(textFields({ extendedText: " ext " })),
  );
  await check(
    "message-text-image-caption",
    runCauseEffect(whatsAppMessageTextNative(textFields({ imageCaption: " cap " }))),
    whatsAppMessageText(textFields({ imageCaption: " cap " })),
  );
  await check(
    "message-text-video-before-document",
    runCauseEffect(whatsAppMessageTextNative(textFields({ videoCaption: "vid", documentCaption: "doc" }))),
    whatsAppMessageText(textFields({ videoCaption: "vid", documentCaption: "doc" })),
  );
  await check(
    "message-text-contacts-fallback",
    runCauseEffect(whatsAppMessageTextNative(textFields({ contactsText: " [Contact: Ann] " }))),
    whatsAppMessageText(textFields({ contactsText: " [Contact: Ann] " })),
  );
  await check(
    "message-text-unicode-trim",
    runCauseEffect(whatsAppMessageTextNative(textFields({ conversation: " hi " }))),
    whatsAppMessageText(textFields({ conversation: " hi " })),
  );

  const noFlags = {
    extendedText: false,
    image: false,
    video: false,
    document: false,
    audio: false,
    contact: false,
    contactsArray: false,
  };
  await check("context-kind-none", runCauseEffect(whatsAppContextKindNative(noFlags)), whatsAppContextKind(noFlags));
  await check(
    "context-kind-extended-wins",
    runCauseEffect(whatsAppContextKindNative({ ...noFlags, extendedText: true, image: true })),
    whatsAppContextKind({ ...noFlags, extendedText: true, image: true }),
  );
  await check(
    "context-kind-image-fallthrough",
    runCauseEffect(whatsAppContextKindNative({ ...noFlags, image: true, contact: true })),
    whatsAppContextKind({ ...noFlags, image: true, contact: true }),
  );
  await check(
    "context-kind-contacts-array",
    runCauseEffect(whatsAppContextKindNative({ ...noFlags, contactsArray: true })),
    whatsAppContextKind({ ...noFlags, contactsArray: true }),
  );

  await check(
    "with-mentions-own-removed",
    runCauseEffect(whatsAppWithMentionsNative("hi @123 there", [{ user: "123", isMe: true }])),
    whatsAppWithMentions("hi @123 there", [{ user: "123", isMe: true }]),
  );
  await check(
    "with-mentions-other-kept",
    runCauseEffect(whatsAppWithMentionsNative("hi @123 there", [{ user: "123", isMe: false }])),
    whatsAppWithMentions("hi @123 there", [{ user: "123", isMe: false }]),
  );
  await check(
    "with-mentions-null-user",
    runCauseEffect(whatsAppWithMentionsNative("hi @123", [{ user: null, isMe: true }])),
    whatsAppWithMentions("hi @123", [{ user: null, isMe: true }]),
  );
  await check(
    "with-mentions-multiple",
    runCauseEffect(
      whatsAppWithMentionsNative("@1 @1 @2", [
        { user: "1", isMe: true },
        { user: "2", isMe: false },
      ]),
    ),
    whatsAppWithMentions("@1 @1 @2", [
      { user: "1", isMe: true },
      { user: "2", isMe: false },
    ]),
  );
  await check(
    "with-mentions-whitespace",
    runCauseEffect(whatsAppWithMentionsNative("a  b\n\nc\nd", [])),
    whatsAppWithMentions("a  b\n\nc\nd", []),
  );
  await check(
    "with-mentions-trim",
    runCauseEffect(whatsAppWithMentionsNative("  hi  ", [])),
    whatsAppWithMentions("  hi  ", []),
  );

  await check(
    "dedup-key-join",
    runCauseEffect(whatsAppDedupKeyNative("5511@s.whatsapp.net", "ID1")),
    whatsAppDedupKeyOf("5511@s.whatsapp.net", "ID1"),
  );
  await check(
    "dedup-key-no-chat",
    runCauseEffect(whatsAppDedupKeyNative(null, "ID1")),
    whatsAppDedupKeyOf(null, "ID1"),
  );
  await check(
    "dedup-key-no-id",
    runCauseEffect(whatsAppDedupKeyNative("5511@s.whatsapp.net", null)),
    whatsAppDedupKeyOf("5511@s.whatsapp.net", null),
  );
  await check("dedup-key-empty-chat", runCauseEffect(whatsAppDedupKeyNative("", "ID1")), whatsAppDedupKeyOf("", "ID1"));
  await check(
    "dedup-key-empty-id",
    runCauseEffect(whatsAppDedupKeyNative("5511@s.whatsapp.net", "")),
    whatsAppDedupKeyOf("5511@s.whatsapp.net", ""),
  );

  const checkContacts = async (label: string, contacts: WhatsAppContactInput[]) => {
    await check(label, runCauseEffect(whatsAppContactsTextNative(contacts)), whatsAppContactsText(contacts));
  };
  await checkContacts("contacts-empty", []);
  await checkContacts("contacts-display-name", [{ displayName: " Ann Lee ", vcard: null }]);
  await checkContacts("contacts-fn", [{ displayName: null, vcard: "BEGIN:VCARD\nFN:Jane Doe\nEND:VCARD" }]);
  await checkContacts("contacts-display-wins", [{ displayName: "Display", vcard: "FN:Card Name" }]);
  await checkContacts("contacts-structured-n", [{ displayName: null, vcard: "N:Doe;Jane;;;" }]);
  await checkContacts("contacts-phones", [
    { displayName: null, vcard: "FN:Jane\nTEL;TYPE=CELL:tel:+1 555 0100\nTEL:222" },
  ]);
  await checkContacts("contacts-phone-limit", [
    { displayName: null, vcard: "FN:J\nTEL:1\nTEL:2\nTEL:3\nTEL:4\nTEL:5\nTEL:6" },
  ]);
  await checkContacts("contacts-folded", [{ displayName: null, vcard: "FN:Jane\n Doe" }]);
  await checkContacts("contacts-escapes", [{ displayName: null, vcard: "FN:Doe\\, Jane\\; Sr." }]);
  await checkContacts("contacts-literal-newline", [{ displayName: "Ann\\nLee", vcard: null }]);
  await checkContacts("contacts-field-slice", [{ displayName: "a".repeat(140), vcard: null }]);
  await checkContacts("contacts-group-key", [{ displayName: null, vcard: "item1.TEL;TYPE=CELL:+1 555" }]);
  await checkContacts("contacts-empty-details", [{ displayName: "  ", vcard: "FN:\nTEL:tel:" }]);
  await checkContacts("contacts-lowercase-key", [{ displayName: null, vcard: "fn:low" }]);
  await checkContacts("contacts-crlf", [{ displayName: null, vcard: "FN:Jane\r\nTEL:111\r\n" }]);
  await checkContacts(
    "contacts-limit",
    Array.from({ length: 21 }, (_, index) => ({ displayName: `N${index}`, vcard: null })),
  );
  await checkContacts("contacts-multiple", [
    { displayName: "Ann", vcard: null },
    { displayName: null, vcard: "FN:Bob\nTEL:999" },
  ]);

  const checkExtension = async (label: string, mimeType: string | null, fallback: string) => {
    await check(
      label,
      runCauseEffect(whatsAppExtensionNative(mimeType, fallback)),
      whatsAppExtension(mimeType, fallback),
    );
  };
  await checkExtension("ext-jpeg-rename", "image/jpeg", "jpg");
  await checkExtension("ext-png", "image/png", "jpg");
  await checkExtension("ext-null-mime", null, "jpg");
  await checkExtension("ext-with-params", "image/jpeg; charset=utf-8", "bin");
  await checkExtension("ext-uppercase", "IMAGE/JPEG", "bin");
  await checkExtension("ext-jpeg-inside", "image/x-jpeg", "bin");
  await checkExtension("ext-jpeg2000", "image/jpeg2000", "bin");
  await checkExtension("ext-plus", "image/svg+xml", "bin");
  await checkExtension("ext-dot", "image/x.icon", "bin");
  await checkExtension("ext-too-long", "image/verylongsubtype", "bin");
  await checkExtension("ext-empty-subtype", "image/", "bin");
  await checkExtension("ext-no-slash", "jpeg", "bin");
  await checkExtension("ext-extra-slash", "a/b/c", "bin");
  await checkExtension("ext-trimmed", "image/ png ", "bin");
  await checkExtension("ext-trailing-semicolon", "image/png;", "bin");
  await checkExtension("ext-inner-space", "image/p ng", "bin");

  const checkSavedNamePart = async (label: string, name: string) => {
    await check(label, runCauseEffect(whatsAppSavedNamePartNative(name)), whatsAppSavedNamePart(name));
  };
  await checkSavedNamePart("saved-name-plain", "report.pdf");
  await checkSavedNamePart("saved-name-collapse-runs", "my file (final)!.pdf");
  await checkSavedNamePart("saved-name-leading-strip", "...__..hidden");
  await checkSavedNamePart("saved-name-leading-spaces", "  hello world");
  await checkSavedNamePart("saved-name-hyphens-kept", "a--b---c.txt");
  await checkSavedNamePart("saved-name-empty", "");
  await checkSavedNamePart("saved-name-only-punct", "!!!");
  await checkSavedNamePart("saved-name-long-ascii", "a".repeat(150));
  await checkSavedNamePart("saved-name-unicode-letters", "café ☕.png");
  await checkSavedNamePart("saved-name-combining-mark", "e\u0301.txt");
  await checkSavedNamePart("saved-name-astral-slice", `${"a".repeat(50)}😀${"b".repeat(60)}`);

  await check(
    "first-copy-level-zero",
    runCauseEffect(whatsAppFirstCopyIdNative([{ secondUpload: true, parentId: "P0" }])),
    whatsAppFirstCopyId([{ secondUpload: true, parentId: "P0" }]),
  );
  await check(
    "first-copy-deeper",
    runCauseEffect(
      whatsAppFirstCopyIdNative([
        { secondUpload: false, parentId: null },
        { secondUpload: true, parentId: "P1" },
      ]),
    ),
    whatsAppFirstCopyId([
      { secondUpload: false, parentId: null },
      { secondUpload: true, parentId: "P1" },
    ]),
  );
  await check(
    "first-copy-no-parent",
    runCauseEffect(whatsAppFirstCopyIdNative([{ secondUpload: true, parentId: null }])),
    whatsAppFirstCopyId([{ secondUpload: true, parentId: null }]),
  );
  await check(
    "first-copy-no-hit",
    runCauseEffect(
      whatsAppFirstCopyIdNative([
        { secondUpload: false, parentId: "PX" },
        { secondUpload: false, parentId: null },
      ]),
    ),
    whatsAppFirstCopyId([
      { secondUpload: false, parentId: "PX" },
      { secondUpload: false, parentId: null },
    ]),
  );
  await check("first-copy-empty", runCauseEffect(whatsAppFirstCopyIdNative([])), whatsAppFirstCopyId([]));
  await check("saved-change-revoke", runCauseEffect(whatsAppSavedChangeNative(1, 1, 2)), whatsAppSavedChange(1, 1, 2));
  await check("saved-change-edit", runCauseEffect(whatsAppSavedChangeNative(2, 1, 2)), whatsAppSavedChange(2, 1, 2));
  await check("saved-change-other", runCauseEffect(whatsAppSavedChangeNative(3, 1, 2)), whatsAppSavedChange(3, 1, 2));
  await check(
    "saved-change-null",
    runCauseEffect(whatsAppSavedChangeNative(null, 1, 2)),
    whatsAppSavedChange(null, 1, 2),
  );

  await check("thread-key-null", runCauseEffect(whatsAppThreadKeyNative(null)), whatsAppThreadKeyOf(null));
  await check(
    "thread-key-with-reply",
    runCauseEffect(whatsAppThreadKeyNative("abc:123")),
    whatsAppThreadKeyOf("abc:123"),
  );
  await check("thread-key-only", runCauseEffect(whatsAppThreadKeyNative("abc")), whatsAppThreadKeyOf("abc"));
  await check("thread-key-empty", runCauseEffect(whatsAppThreadKeyNative("")), whatsAppThreadKeyOf(""));
  await check("thread-key-leading-colon", runCauseEffect(whatsAppThreadKeyNative(":x")), whatsAppThreadKeyOf(":x"));
  await check("quote-id-null-thread", runCauseEffect(whatsAppQuoteIdNative(null)), whatsAppQuoteIdOf(null));
  await check("quote-id-dm-thread", runCauseEffect(whatsAppQuoteIdNative("dm:123")), whatsAppQuoteIdOf("dm:123"));
  await check("quote-id-plain-thread", runCauseEffect(whatsAppQuoteIdNative("abc")), whatsAppQuoteIdOf("abc"));
  await check("quote-id-trailing-colon", runCauseEffect(whatsAppQuoteIdNative("abc:")), whatsAppQuoteIdOf("abc:"));
  await check("quote-id-empty", runCauseEffect(whatsAppQuoteIdNative("")), whatsAppQuoteIdOf(""));
  await check("quote-id-leading-colon", runCauseEffect(whatsAppQuoteIdNative(":123")), whatsAppQuoteIdOf(":123"));
  await check("quote-id-three-parts", runCauseEffect(whatsAppQuoteIdNative("a:b:c")), whatsAppQuoteIdOf("a:b:c"));
  await check("quote-id-bare-dm", runCauseEffect(whatsAppQuoteIdNative("dm")), whatsAppQuoteIdOf("dm"));

  await check(
    "directions-own-chat",
    runCauseEffect(whatsAppDirectionsNative(true, "111", ["111", "222", ""])),
    whatsAppDirections(true, "111", ["111", "222", ""]),
  );
  await check(
    "directions-null-own",
    runCauseEffect(whatsAppDirectionsNative(true, null, ["111"])),
    whatsAppDirections(true, null, ["111"]),
  );
  await check(
    "directions-outgoing-incoming",
    runCauseEffect(whatsAppDirectionsNative(false, "111", ["111", "222", "333"])),
    whatsAppDirections(false, "111", ["111", "222", "333"]),
  );
  await check(
    "directions-empty-author",
    runCauseEffect(whatsAppDirectionsNative(false, "111", [""])),
    whatsAppDirections(false, "111", [""]),
  );
  await check(
    "directions-empty-list",
    runCauseEffect(whatsAppDirectionsNative(false, "111", [])),
    whatsAppDirections(false, "111", []),
  );
  await check("masked-short", runCauseEffect(whatsAppMaskedNumberNative("123")), whatsAppMaskedNumber("123"));
  await check("masked-exactly-four", runCauseEffect(whatsAppMaskedNumberNative("1234")), whatsAppMaskedNumber("1234"));
  await check("masked-five", runCauseEffect(whatsAppMaskedNumberNative("12345")), whatsAppMaskedNumber("12345"));
  await check(
    "masked-long",
    runCauseEffect(whatsAppMaskedNumberNative("5511987654321")),
    whatsAppMaskedNumber("5511987654321"),
  );
  await check("masked-empty", runCauseEffect(whatsAppMaskedNumberNative("")), whatsAppMaskedNumber(""));

  const report = { ok: true, binary, cases, scenariosEqual: true };
  await writeFile(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

main().catch(async (cause) => {
  const report = {
    ok: false,
    error: cause instanceof Error ? cause.message : String(cause),
    stack: cause instanceof Error ? cause.stack : undefined,
  };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(REPORT, `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
