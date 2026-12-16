import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { whatsAppContactsText } from "../src/backend/messaging/whatsapp/whatsapp-render";

const whatsAppText = (markdown: string) => {
  const native = whatsappRenderOps.whatsAppTextNative(markdown);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};
const whatsAppWithMentions = (...args: Parameters<typeof whatsAppWithMentionsNative>) =>
  whatsAppWithMentionsNative(...args);

import {
  whatsAppContactsTextNative,
  whatsAppWithMentionsNative,
  operations as whatsappRenderOps,
} from "../src/backend/messaging/whatsapp/whatsapp-render-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "whatsapp-text-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const contacts = [
  { displayName: "Ann Lee", vcard: null },
  { displayName: null, vcard: "FN:Jane Doe\nTEL:+1 555 0100\nTEL:tel:+1 555 0101" },
  { displayName: null, vcard: null },
];
const results: CaseResult[] = [];
function checkWired(name: string, wiredFn: () => unknown, nativeFn: () => unknown, expected: unknown): void {
  process.env.OPENBOT_WHATSAPP_RENDER_DISABLED = "1";
  const fallbackExpected = wiredFn();
  delete process.env.OPENBOT_WHATSAPP_RENDER_DISABLED;
  const native = nativeFn();
  const wired = wiredFn();
  process.env.OPENBOT_WHATSAPP_RENDER_DISABLED = "1";
  const fallback = wiredFn();
  delete process.env.OPENBOT_WHATSAPP_RENDER_DISABLED;
  results.push({
    name,
    pass:
      JSON.stringify(native) === JSON.stringify(expected) &&
      JSON.stringify(wired) === JSON.stringify(expected) &&
      JSON.stringify(fallback) === JSON.stringify(expected) &&
      JSON.stringify(fallbackExpected) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
  });
}
checkWired(
  "with-mentions",
  () =>
    whatsAppWithMentions("hi @ann and @me  there", [
      { user: "me", isMe: true },
      { user: "ann", isMe: false },
    ]),
  () =>
    whatsAppWithMentionsNative("hi @ann and @me  there", [
      { user: "me", isMe: true },
      { user: "ann", isMe: false },
    ]),
  "hi @ann and there",
);
checkWired(
  "contacts",
  () => whatsAppContactsText(contacts),
  () => whatsAppContactsTextNative(contacts),
  "[Contact: Ann Lee]\n[Contact: Jane Doe +1 555 0100, +1 555 0101]\n[Contact]",
);
checkWired(
  "whatsapp-text",
  () => whatsAppText("# Title\n- a **bold** move\nsee [docs](https://example.com) and `code`"),
  () => whatsappRenderOps.whatsAppTextNative("# Title\n- a **bold** move\nsee [docs](https://example.com) and `code`"),
  "*Title*\n- a *bold* move\nsee docs (https://example.com) and `code`",
);
checkWired(
  "whatsapp-fence",
  () => whatsAppText("```\n# not heading\n```"),
  () => whatsappRenderOps.whatsAppTextNative("```\n# not heading\n```"),
  "```\n# not heading\n```",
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
  throw new Error(`${report.failed} whatsapp text case(s) differ. See ${join(outDir, "report.json")}`);
}
