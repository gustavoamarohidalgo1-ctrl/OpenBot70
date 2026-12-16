import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  whatsAppMaskedNumber,
  whatsAppMessageText,
  whatsAppThreadKeyOf,
} from "../src/backend/messaging/whatsapp/whatsapp-render";

const whatsAppContextKind = (flags: WhatsAppContextFlagsNative) =>
  whatsappRenderOps.whatsAppContextKindNative(flags) ?? null;
const whatsAppDedupKeyOf = (chat: string | null, id: string | null) => {
  const native = whatsappRenderOps.whatsAppDedupKeyNative(chat, id);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};
const whatsAppDirections = (...args: Parameters<typeof whatsappRenderOps.whatsAppDirectionsNative>) => {
  const native = whatsappRenderOps.whatsAppDirectionsNative(...args);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};
const whatsAppExtension = (...args: Parameters<typeof whatsappRenderOps.whatsAppExtensionNative>) => {
  const native = whatsappRenderOps.whatsAppExtensionNative(...args);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};
const whatsAppFirstCopyId = (...args: Parameters<typeof whatsAppFirstCopyIdNative>) => {
  const native = whatsAppFirstCopyIdNative(...args);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};
const whatsAppQuoteIdOf = (...args: Parameters<typeof whatsappRenderOps.whatsAppQuoteIdNative>) => {
  const native = whatsappRenderOps.whatsAppQuoteIdNative(...args);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};
const whatsAppSavedChange = (...args: Parameters<typeof whatsappRenderOps.whatsAppSavedChangeNative>) => {
  const native = whatsappRenderOps.whatsAppSavedChangeNative(...args);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};
const whatsAppSavedNamePart = (...args: Parameters<typeof whatsappRenderOps.whatsAppSavedNamePartNative>) => {
  const native = whatsappRenderOps.whatsAppSavedNamePartNative(...args);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};

import {
  type WhatsAppContextFlagsNative,
  whatsAppFirstCopyIdNative,
  operations as whatsappRenderOps,
} from "../src/backend/messaging/whatsapp/whatsapp-render-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "whatsapp-render-native-e2e");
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

function flags(over: Partial<WhatsAppContextFlagsNative>): WhatsAppContextFlagsNative {
  return {
    extendedText: false,
    image: false,
    video: false,
    document: false,
    audio: false,
    contact: false,
    contactsArray: false,
    ...over,
  };
}

const baseFields = {
  conversation: null,
  extendedText: null,
  imageCaption: null,
  videoCaption: null,
  documentCaption: null,
  contactsText: " contacts ",
};

record(
  "messageText:conversation-priority-trim",
  whatsappRenderOps.whatsAppMessageTextNative({ ...baseFields, conversation: "  hi  ", extendedText: "ext" }) === "hi",
  true,
);
record(
  "messageText:extended-fallback",
  whatsappRenderOps.whatsAppMessageTextNative({ ...baseFields, extendedText: " ext " }) === "ext",
  true,
);
record("messageText:contacts-last", whatsappRenderOps.whatsAppMessageTextNative(baseFields) === "contacts", true);
record(
  "messageText:empty-conversation-wins",
  whatsappRenderOps.whatsAppMessageTextNative({ ...baseFields, conversation: "", contactsText: "other" }) === "",
  true,
);
record("messageText:wired", whatsAppMessageText({ ...baseFields, imageCaption: " cap " }) === "cap", true);

record(
  "contextKind:extended-first",
  whatsappRenderOps.whatsAppContextKindNative(flags({ extendedText: true, image: true })) === "extendedText",
  true,
);
record(
  "contextKind:image-over-video",
  whatsappRenderOps.whatsAppContextKindNative(flags({ image: true, video: true })) === "image",
  true,
);
record(
  "contextKind:audio",
  whatsappRenderOps.whatsAppContextKindNative(flags({ audio: true, contact: true })) === "audio",
  true,
);
record("contextKind:none", whatsappRenderOps.whatsAppContextKindNative(flags({})) === null, true);
record("contextKind:wired-none", whatsAppContextKind(flags({})) === null, true);

record("threadKey:null-dm", whatsappRenderOps.whatsAppThreadKeyNative(null) === "dm", true);
record("threadKey:direct", whatsappRenderOps.whatsAppThreadKeyNative("dm") === "dm", true);
record("threadKey:colon-forms", whatsappRenderOps.whatsAppThreadKeyNative("thread9:msg1") === "thread9", true);
record("threadKey:empty-stays-empty", whatsappRenderOps.whatsAppThreadKeyNative("") === "", true);
record("threadKey:wired", whatsAppThreadKeyOf("thread9:msg1") === "thread9", true);

record("quoteId:null", whatsappRenderOps.whatsAppQuoteIdNative(null) === null, true);
record("quoteId:direct-null", whatsappRenderOps.whatsAppQuoteIdNative("dm") === null, true);
record("quoteId:reply-present", whatsappRenderOps.whatsAppQuoteIdNative("dm:msg1") === "msg1", true);
record("quoteId:thread-fallback", whatsappRenderOps.whatsAppQuoteIdNative("thread9") === "thread9", true);
record("quoteId:reply-over-thread", whatsappRenderOps.whatsAppQuoteIdNative("thread9:msg1") === "msg1", true);
record("quoteId:wired", whatsAppQuoteIdOf("thread9:msg1") === "msg1", true);

record("firstCopy:empty", whatsAppFirstCopyIdNative([]) === null, true);
record("firstCopy:none-second", whatsAppFirstCopyIdNative([{ secondUpload: false, parentId: "p1" }]) === null, true);
record(
  "firstCopy:first-second-wins",
  whatsAppFirstCopyIdNative([
    { secondUpload: false, parentId: "p1" },
    { secondUpload: true, parentId: "p2" },
    { secondUpload: true, parentId: "p3" },
  ]) === "p2",
  true,
);
record("firstCopy:null-parent", whatsAppFirstCopyIdNative([{ secondUpload: true, parentId: null }]) === null, true);
record("firstCopy:wired", whatsAppFirstCopyId([{ secondUpload: true, parentId: "p9" }]) === "p9", true);

record("savedChange:revoke", whatsappRenderOps.whatsAppSavedChangeNative(5, 5, 7) === true, true);
record("savedChange:edit", whatsappRenderOps.whatsAppSavedChangeNative(7, 5, 7) === true, true);
record("savedChange:other", whatsappRenderOps.whatsAppSavedChangeNative(9, 5, 7) === false, true);
record("savedChange:null-type", whatsappRenderOps.whatsAppSavedChangeNative(null, 5, 7) === false, true);
record("savedChange:wired", whatsAppSavedChange(7, 5, 7) === true, true);

record("extension:jpeg-normalized", whatsappRenderOps.whatsAppExtensionNative("image/jpeg", "bin") === "jpg", true);
record("extension:jpeg-substring", whatsappRenderOps.whatsAppExtensionNative("image/jpegx", "bin") === "jpgx", true);
record(
  "extension:parameters-stripped",
  whatsappRenderOps.whatsAppExtensionNative("image/png; charset=utf-8", "bin") === "png",
  true,
);
record("extension:uppercase-fallback", whatsappRenderOps.whatsAppExtensionNative("IMAGE/PNG", "bin") === "bin", true);
record("extension:null-fallback", whatsappRenderOps.whatsAppExtensionNative(null, "bin") === "bin", true);
record("extension:empty-subtype-fallback", whatsappRenderOps.whatsAppExtensionNative("image/", "bin") === "bin", true);
record(
  "extension:long-subtype-fallback",
  whatsappRenderOps.whatsAppExtensionNative("image/verylongsubtype", "bin") === "bin",
  true,
);
record("extension:wired-jpeg", whatsAppExtension("image/jpeg", "bin") === "jpg", true);

record(
  "directions:own-chat-all-null",
  JSON.stringify(whatsappRenderOps.whatsAppDirectionsNative(true, "111", ["111", "222"])) === "[null,null]",
  true,
);
record(
  "directions:in-out-empty",
  JSON.stringify(whatsappRenderOps.whatsAppDirectionsNative(false, "111", ["111", "222", ""])) ===
    '["outgoing","incoming",null]',
  true,
);
record(
  "directions:no-own-number",
  JSON.stringify(whatsappRenderOps.whatsAppDirectionsNative(false, null, ["222"])) === '["incoming"]',
  true,
);
record("directions:wired", JSON.stringify(whatsAppDirections(false, "111", ["111"])) === '["outgoing"]', true);

record("masked:short-kept", whatsappRenderOps.whatsAppMaskedNumberNative("1234") === "1234", true);
record("masked:long", whatsappRenderOps.whatsAppMaskedNumberNative("12345") === "+•2345", true);
record("masked:longer", whatsappRenderOps.whatsAppMaskedNumberNative("1234567890") === "+••••••7890", true);
record("masked:wired", whatsAppMaskedNumber("5551234") === "+•••1234", true);

record("dedup:both", whatsappRenderOps.whatsAppDedupKeyNative("chat1", "id1") === "chat1:id1", true);
record("dedup:null-chat", whatsappRenderOps.whatsAppDedupKeyNative(null, "id1") === null, true);
record("dedup:empty-id", whatsappRenderOps.whatsAppDedupKeyNative("chat1", "") === null, true);
record("dedup:wired", whatsAppDedupKeyOf("chat1", "id1") === "chat1:id1", true);

record("savedName:cleaning", whatsappRenderOps.whatsAppSavedNamePartNative("my file!.png") === "my_file_.png", true);
record("savedName:run-collapses", whatsappRenderOps.whatsAppSavedNamePartNative("a  b") === "a_b", true);
record(
  "savedName:leading-strip",
  whatsappRenderOps.whatsAppSavedNamePartNative("..hidden_name") === "hidden_name",
  true,
);
record("savedName:underscore-lead", whatsappRenderOps.whatsAppSavedNamePartNative("__lead") === "lead", true);
record(
  "savedName:hundred-slice",
  whatsappRenderOps.whatsAppSavedNamePartNative("x".repeat(120)) === "x".repeat(100),
  true,
);
record("savedName:wired", whatsAppSavedNamePart("my file.png") === "my_file.png", true);

record(
  "nonascii:messageText-fallback",
  whatsappRenderOps.whatsAppMessageTextNative({ ...baseFields, contactsText: "café" }) === undefined,
  false,
);
record("nonascii:savedName-fallback", whatsappRenderOps.whatsAppSavedNamePartNative("café") === undefined, false);
record("nonascii:savedName-wired-keeps-letter", whatsAppSavedNamePart("café") === "café", false);
record(
  "nonascii:extension-fallback",
  whatsappRenderOps.whatsAppExtensionNative("image/café", "bin") === undefined,
  false,
);
record("nonascii:extension-wired-fallback-value", whatsAppExtension("image/café", "bin") === "bin", false);
record("nonascii:masked-wired", whatsAppMaskedNumber("1234567890") === "+••••••7890", true);

process.env.OPENBOT_WHATSAPP_RENDER_DISABLED = "1";
record(
  "disabled-env:facade-undefined",
  whatsappRenderOps.whatsAppSavedNamePartNative("file name") === undefined,
  false,
);
record("disabled-env:wired-fallback", whatsAppSavedNamePart("file name") === "file_name", false);
record("disabled-env:wired-messageText", whatsAppMessageText({ ...baseFields, conversation: " hi " }) === "hi", false);
delete process.env.OPENBOT_WHATSAPP_RENDER_DISABLED;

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
  throw new Error(`${report.failed} whatsapp render case(s) differ. See ${join(outDir, "report.json")}`);
}
