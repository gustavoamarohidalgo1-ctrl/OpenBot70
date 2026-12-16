import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { proto, type WAMessage } from "@openbot/whatsapp/baileys";
import {
  contactInputs,
  contextFlags,
  contextInfoOfKind,
  firstCopyLevels,
  isoTime,
  messageTextFields,
  sentAt,
  userOf,
} from "../src/backend/messaging/whatsapp/whatsapp-events";
import { operations as whatsappEventsOps } from "../src/backend/messaging/whatsapp/whatsapp-events-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "whatsapp-events-helpers-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

const content = {
  conversation: "hello there",
  extendedTextMessage: { text: "extended", contextInfo: { mentionedJid: ["1@s.whatsapp.net"] } },
  imageMessage: { caption: "a photo", contextInfo: { stanzaId: "stanza-1" } },
  contactMessage: { displayName: "Ada", vcard: "BEGIN:VCARD" },
};

push(results, "context-flags", parsed(whatsappEventsOps.contextFlagsNative(content)), contextFlags(content));
push(
  results,
  "context-info-image",
  parsed(whatsappEventsOps.contextInfoOfKindNative(content, "image")),
  contextInfoOfKind(content, "image"),
);
push(
  results,
  "message-text-fields",
  parsed(whatsappEventsOps.messageTextFieldsNative(content, "Ada: +1 555")),
  messageTextFields(content, "Ada: +1 555"),
);
push(results, "contact-inputs", parsed(whatsappEventsOps.contactInputsNative(content)), contactInputs(content));
push(results, "user-of", whatsappEventsOps.userOfNative("12345:7@s.whatsapp.net"), userOf("12345:7@s.whatsapp.net"));
push(results, "user-of-lid", whatsappEventsOps.userOfNative("98765@lid"), userOf("98765@lid"));

const message = {
  messageContextInfo: {
    messageAssociation: {
      associationType: proto.MessageAssociation.AssociationType.HD_IMAGE_DUAL_UPLOAD,
      parentMessageKey: { id: "parent-1" },
    },
  },
  ephemeralMessage: {
    message: {
      messageContextInfo: { messageAssociation: { associationType: 1, parentMessageKey: { id: "parent-2" } } },
    },
  },
};
const uploadTypes = [
  proto.MessageAssociation.AssociationType.HD_IMAGE_DUAL_UPLOAD,
  proto.MessageAssociation.AssociationType.HD_VIDEO_DUAL_UPLOAD,
  proto.MessageAssociation.AssociationType.HEVC_VIDEO_DUAL_UPLOAD,
];
push(
  results,
  "first-copy-levels",
  parsed(whatsappEventsOps.firstCopyLevelsNative(message, uploadTypes)),
  firstCopyLevels(message),
);

const waMessage: WAMessage = {
  key: { remoteJid: "12345@s.whatsapp.net", fromMe: false, id: "wam-1" },
  messageTimestamp: 1735689600,
};
push(results, "sent-at", whatsappEventsOps.sentAtNative(1735689600), String(sentAt(waMessage)));
push(results, "iso-time", whatsappEventsOps.isoTimeNative(1735689600000), isoTime(waMessage));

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
  throw new Error(`${report.failed} whatsapp events helper case(s) differ. See ${join(outDir, "report.json")}`);
}
