import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  allowsContact,
  answersEveryMessage,
  isReadOnlyChat,
  type SenderFacts,
  type WhatsAppSenderRules,
  whatsAppNumberForms,
} from "../src/backend/messaging/whatsapp/whatsapp-senders";
import {
  allowsContactNative,
  answersEveryMessageNative,
  callNative,
  isReadOnlyChatNative,
  pairingDecisionNative,
  pairingNameNative,
  type SenderDecisionNative,
  type SenderFactsNative,
  takeRequestIndexNative,
  type WhatsAppSenderRulesNative,
  whatsAppNumberFormsNative,
} from "../src/backend/messaging/whatsapp/whatsapp-senders-native";
import { stringArray } from "../src/backend/native-guards";

function liveRequestIndicesNative(expiresAtMs: (number | null)[], now: number) {
  const indices = callNative({ op: "liveRequestIndices", expiresAtMs, now })?.indices;
  return Array.isArray(indices) &&
    indices.every(
      (index) => typeof index === "number" && Number.isInteger(index) && index >= 0 && index < expiresAtMs.length,
    )
    ? indices
    : undefined;
}
function mapKeys(value: unknown): string[] | undefined {
  try {
    if (!(value instanceof Map)) return undefined;
    return stringArray([...value.keys()]);
  } catch {
    return undefined;
  }
}
function setValues(value: unknown): string[] | undefined {
  try {
    if (!(value instanceof Set)) return undefined;
    return stringArray([...value.values()]);
  } catch {
    return undefined;
  }
}
function senderDecisionNative(
  rules: WhatsAppSenderRulesNative,
  facts: SenderFactsNative,
): SenderDecisionNative | undefined {
  return callNative.decode("senderDecisionNative", {
    op: "senderDecision",
    ownNumber: rules.ownNumber,
    contacts: mapKeys(rules.contacts),
    groups: setValues(rules.groups),
    readOnly: setValues(rules.readOnly),
    ...facts,
  });
}
const senderDecision = (...args: Parameters<typeof senderDecisionNative>) => {
  const native = senderDecisionNative(...args);
  if (native === undefined) return { type: "ignore" };
  return native;
};

const outDir = join(import.meta.dir, "..", ".openbot-build", "whatsapp-senders-native-e2e");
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

function makeRules(over: Partial<WhatsAppSenderRules>): WhatsAppSenderRules {
  return {
    ownNumber: false,
    contacts: new Map([
      ["111", "Ada"],
      ["222", "Bob"],
    ]),
    groups: new Set(["group1@g.us", "groupro@g.us"]),
    readOnly: new Set(["groupro@g.us", "222"]),
    everyMessage: new Set(["group1@g.us", "groupro@g.us"]),
    ...over,
  };
}

function makeFacts(over: Partial<SenderFacts>): SenderFacts {
  return {
    isGroup: false,
    chatJid: "111@s.whatsapp.net",
    authorNumber: "111",
    contactNumber: "111",
    isSelfChat: false,
    fromMe: false,
    ...over,
  };
}

function decide(rules: WhatsAppSenderRules, facts: SenderFacts) {
  return senderDecisionNative(rules, facts)?.type ?? "none";
}

record(
  "sender:self-chat-allow",
  decide(makeRules({}), makeFacts({ isSelfChat: true, authorNumber: "999" })) === "allow",
  true,
);
record(
  "sender:allowed-group",
  decide(
    makeRules({}),
    makeFacts({ isGroup: true, chatJid: "group1@g.us", authorNumber: "999", contactNumber: null }),
  ) === "allow",
  true,
);
record(
  "sender:read-only-group-save",
  decide(
    makeRules({}),
    makeFacts({ isGroup: true, chatJid: "groupro@g.us", authorNumber: "999", contactNumber: null }),
  ) === "save",
  true,
);
record(
  "sender:unknown-group-ignore",
  decide(
    makeRules({}),
    makeFacts({ isGroup: true, chatJid: "other@g.us", authorNumber: "111", contactNumber: null }),
  ) === "ignore",
  true,
);
record(
  "sender:from-me-group-save",
  decide(makeRules({}), makeFacts({ isGroup: true, chatJid: "group1@g.us", fromMe: true, contactNumber: null })) ===
    "save",
  true,
);
record(
  "sender:from-me-unknown-ignore",
  decide(makeRules({}), makeFacts({ isGroup: true, chatJid: "other@g.us", fromMe: true, contactNumber: null })) ===
    "ignore",
  true,
);
record("sender:allowed-contact", decide(makeRules({}), makeFacts({})) === "allow", true);
record(
  "sender:read-only-contact-save",
  decide(makeRules({}), makeFacts({ authorNumber: "222", contactNumber: "222", chatJid: "222@s.whatsapp.net" })) ===
    "save",
  true,
);
record(
  "sender:unknown-author-pair",
  decide(makeRules({}), makeFacts({ authorNumber: "999", contactNumber: "999" })) === "pair",
  true,
);
record(
  "sender:unknown-author-own-ignore",
  decide(makeRules({ ownNumber: true }), makeFacts({ authorNumber: "999", contactNumber: "999" })) === "ignore",
  true,
);
record(
  "sender:no-author-ignore",
  decide(makeRules({}), makeFacts({ authorNumber: null, contactNumber: null })) === "ignore",
  true,
);
record(
  "sender:empty-author-ignore",
  decide(makeRules({}), makeFacts({ authorNumber: "", contactNumber: "" })) === "ignore",
  true,
);
record("sender:from-me-dm-contact-save", decide(makeRules({}), makeFacts({ fromMe: true })) === "save", true);
record(
  "sender:brazil-alternate-contact",
  decide(
    makeRules({ contacts: new Map([["551187654321", "Ada"]]) }),
    makeFacts({ authorNumber: "5511987654321", contactNumber: "5511987654321" }),
  ) === "allow",
  true,
);
record(
  "sender:wired-allowed-group",
  senderDecision(makeRules({}), makeFacts({ isGroup: true, chatJid: "group1@g.us", contactNumber: null })).type ===
    "allow",
  true,
);

record("every:group1-true", answersEveryMessageNative(makeRules({}), "group1@g.us") === true, true);
record("every:read-only-false", answersEveryMessageNative(makeRules({}), "groupro@g.us") === false, true);
record("every:unknown-false", answersEveryMessageNative(makeRules({}), "other@g.us") === false, true);
record("every:wired", answersEveryMessage(makeRules({}), "group1@g.us") === true, true);

const roRules = makeRules({ readOnly: new Set(["groupro@g.us", "111", "551187654321"]) });
record("readonly:group-hit", isReadOnlyChatNative(roRules, "groupro@g.us") === true, true);
record("readonly:group-miss", isReadOnlyChatNative(roRules, "other@g.us") === false, true);
record("readonly:contact-hit", isReadOnlyChatNative(roRules, "111@s.whatsapp.net") === true, true);
record("readonly:contact-device-hit", isReadOnlyChatNative(roRules, "111:5@s.whatsapp.net") === true, true);
record("readonly:contact-miss", isReadOnlyChatNative(roRules, "222@s.whatsapp.net") === false, true);
record("readonly:brazil-alternate-hit", isReadOnlyChatNative(roRules, "5511987654321@s.whatsapp.net") === true, true);
record("readonly:wired", isReadOnlyChat(roRules, "111@s.whatsapp.net") === true, true);

record(
  "forms:brazil-with-nine",
  JSON.stringify(whatsAppNumberFormsNative("5511987654321")) === '["5511987654321","551187654321"]',
  true,
);
record(
  "forms:brazil-without-nine",
  JSON.stringify(whatsAppNumberFormsNative("551176543210")) === '["551176543210","5511976543210"]',
  true,
);
record(
  "forms:brazil-area-zero-plain",
  JSON.stringify(whatsAppNumberFormsNative("550198765432")) === '["550198765432"]',
  true,
);
record(
  "forms:mexico-with-one",
  JSON.stringify(whatsAppNumberFormsNative("5215512345678")) === '["5215512345678","525512345678"]',
  true,
);
record(
  "forms:mexico-without-one",
  JSON.stringify(whatsAppNumberFormsNative("525512345678")) === '["525512345678","5215512345678"]',
  true,
);
record("forms:plain", JSON.stringify(whatsAppNumberFormsNative("123456")) === '["123456"]', true);
record(
  "forms:wired-brazil",
  JSON.stringify(whatsAppNumberForms("5511987654321")) === '["5511987654321","551187654321"]',
  true,
);

const contactRules = makeRules({
  contacts: new Map([
    ["551187654321", "Ada"],
    ["525512345678", "Bob"],
    ["111", "Cid"],
  ]),
});
record("allows:brazil-alternate", allowsContactNative(contactRules, "5511987654321") === true, true);
record("allows:mexico-alternate", allowsContactNative(contactRules, "5215512345678") === true, true);
record("allows:exact", allowsContactNative(contactRules, "111") === true, true);
record("allows:miss", allowsContactNative(contactRules, "999") === false, true);
record("allows:wired", allowsContact(contactRules, "5511987654321") === true, true);

record("nonascii:forms-fallback", whatsAppNumberFormsNative("café") === undefined, false);
record("nonascii:forms-wired", JSON.stringify(whatsAppNumberFormsNative("café") ?? ["café"]) === '["café"]', false);
record(
  "nonascii:sender-fallback",
  senderDecisionNative(makeRules({}), makeFacts({ isGroup: true, chatJid: "café@g.us", contactNumber: null })) ===
    undefined,
  false,
);
record(
  "nonascii:sender-wired-fallback",
  senderDecision(makeRules({}), makeFacts({ isGroup: true, chatJid: "café@g.us", contactNumber: null })).type ===
    "ignore",
  false,
);
record("nonascii:allows-fallback", allowsContactNative(makeRules({}), "café") === undefined, false);

process.env.OPENBOT_WHATSAPP_SENDERS_DISABLED = "1";
record("disabled-env:facade-undefined", whatsAppNumberFormsNative("5511987654321") === undefined, false);
delete process.env.OPENBOT_WHATSAPP_SENDERS_DISABLED;
record(
  "disabled-env:wired-forms",
  JSON.stringify(whatsAppNumberForms("5511987654321")) === '["5511987654321","551187654321"]',
  false,
);
record("disabled-env:wired-sender", senderDecision(makeRules({}), makeFacts({})).type === "allow", false);
delete process.env.OPENBOT_WHATSAPP_SENDERS_DISABLED;

record(
  "pairing-requests",
  JSON.stringify(liveRequestIndicesNative([100, 5000, null, 3000], 4000)) === "[1]" &&
    pairingDecisionNative({ existingCode: "ABC", liveCount: 99, limit: 10 }) === "existing" &&
    pairingDecisionNative({ existingCode: null, liveCount: 10, limit: 10 }) === "full" &&
    pairingDecisionNative({ existingCode: null, liveCount: 0, limit: 10 }) === "create" &&
    pairingNameNative("  Ana  ", "sender-1", 80) === "  Ana  " &&
    pairingNameNative("", "sender-1", 80) === "sender-1" &&
    takeRequestIndexNative(["A", "B"], "B") === 1 &&
    takeRequestIndexNative(["A"], "Z") === null,
  true,
);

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
  throw new Error(`${report.failed} whatsapp senders case(s) differ. See ${join(outDir, "report.json")}`);
}
