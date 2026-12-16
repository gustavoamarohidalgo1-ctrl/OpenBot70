import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as nativeOps } from "../src/backend/messaging/telegram/telegram-render-native";

function escapeHtml(text: string): string {
  const native = nativeOps.telegramEscapeHtmlNative(text);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const hasTelegramMention = (markdown: string) => {
  const native = telegramRenderOps.telegramHasMentionNative(markdown, FENCE);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};
const telegramMentionIds = (rendered: string) => {
  const native = telegramRenderOps.telegramMentionIdsNative(rendered);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};
const telegramPlainText = (markdown: string) => {
  const native = telegramRenderOps.telegramInertMentionsNative(markdown);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};

import { operations as telegramRenderOps } from "../src/backend/messaging/telegram/telegram-render-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "telegram-render-native-e2e");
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

const FENCE = "```";
const JOINER = "\u2060";

record("escape:all", telegramRenderOps.telegramEscapeHtmlNative("a & b < c > d") === "a &amp; b &lt; c &gt; d", true);
record("escape:order", telegramRenderOps.telegramEscapeHtmlNative("&lt;") === "&amp;lt;", true);
record("escape:empty", telegramRenderOps.telegramEscapeHtmlNative("") === "", true);
record("escape:wired", escapeHtml("<x> &") === "&lt;x&gt; &amp;", true);
record("escape:nonascii-fallback", telegramRenderOps.telegramEscapeHtmlNative("café") === undefined, false);
record("escape:nonascii-wired", escapeHtml("café <") === "café &lt;", false);

record("inert:letter", telegramRenderOps.telegramInertMentionsNative("@alice") === `@${JOINER}alice`, true);
record("inert:digit", telegramRenderOps.telegramInertMentionsNative("@12345") === `@${JOINER}12345`, true);
record("inert:underscore", telegramRenderOps.telegramInertMentionsNative("@_bot") === `@${JOINER}_bot`, true);
record("inert:plain-at", telegramRenderOps.telegramInertMentionsNative("mail @ home") === "mail @ home", true);
record("inert:at-end", telegramRenderOps.telegramInertMentionsNative("hi @") === "hi @", true);
record("inert:wired", telegramPlainText("@alice hi") === `@${JOINER}alice hi`, true);
record("inert:nonascii-fallback", telegramRenderOps.telegramInertMentionsNative("café @alice") === undefined, false);

record("mention:numeric", telegramRenderOps.telegramHasMentionNative("hi @12345 there", FENCE) === true, true);
record("mention:name", telegramRenderOps.telegramHasMentionNative("hi @alice_1 there", FENCE) === true, true);
record("mention:too-short-name", telegramRenderOps.telegramHasMentionNative("hi @ab there", FENCE) === false, true);
record("mention:too-short-number", telegramRenderOps.telegramHasMentionNative("hi @123 there", FENCE) === false, true);
record("mention:inside-fence", telegramRenderOps.telegramHasMentionNative("```\n@alice\n```", FENCE) === false, true);
record(
  "mention:inside-code-span",
  telegramRenderOps.telegramHasMentionNative("run `@alice` now", FENCE) === false,
  true,
);
record(
  "mention:inside-link",
  telegramRenderOps.telegramHasMentionNative("[docs](https://example.test/@alice)", FENCE) === false,
  true,
);
record("mention:word-before", telegramRenderOps.telegramHasMentionNative("mail@alice", FENCE) === false, true);
record("mention:double-at", telegramRenderOps.telegramHasMentionNative("@@alice", FENCE) === false, true);
record("mention:wired", hasTelegramMention("hi @alice_1") === true, true);
record("mention:wired-fence", hasTelegramMention("```\n@alice\n```") === false, true);
record(
  "mention:nonascii-fallback",
  telegramRenderOps.telegramHasMentionNative("café @alice", FENCE) === undefined,
  false,
);

record(
  "ids:unique-order",
  JSON.stringify(
    telegramRenderOps.telegramMentionIdsNative(
      "\uE000@\u2060123\uE000 and \uE000@456\uE000 and \uE000@\u2060123\uE000",
    ),
  ) === '["123","456"]',
  true,
);
record("ids:none", JSON.stringify(telegramRenderOps.telegramMentionIdsNative("plain text")) === "[]", true);
record("ids:wired", JSON.stringify(telegramMentionIds("\uE000@789\uE000")) === '["789"]', true);
record("ids:nonascii-fallback", telegramRenderOps.telegramMentionIdsNative("café") === undefined, false);

record("lang:plain", telegramRenderOps.telegramCodeLanguageNative("```python", FENCE) === "python", true);
record("lang:with-plus", telegramRenderOps.telegramCodeLanguageNative("```c++", FENCE) === "c++", true);
record("lang:with-hash", telegramRenderOps.telegramCodeLanguageNative("```c#", FENCE) === "c#", true);
record("lang:invalid-space", telegramRenderOps.telegramCodeLanguageNative("```my lang", FENCE) === "", true);
record("lang:empty", telegramRenderOps.telegramCodeLanguageNative("```", FENCE) === "", true);
record("lang:trailing-space", telegramRenderOps.telegramCodeLanguageNative("```ts  ", FENCE) === "ts", true);
record("lang:nonascii-fallback", telegramRenderOps.telegramCodeLanguageNative("```café", FENCE) === undefined, false);

process.env.OPENBOT_TELEGRAM_RENDER_DISABLED = "1";
record("disabled-env:escape-fallback", telegramRenderOps.telegramEscapeHtmlNative("<") === undefined, false);
record(
  "disabled-env:wired-fallback",
  escapeHtml("<") === "&lt;" && telegramPlainText("@alice") === `@${JOINER}alice`,
  false,
);
delete process.env.OPENBOT_TELEGRAM_RENDER_DISABLED;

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
  throw new Error(`${report.failed} telegram render case(s) differ. See ${join(outDir, "report.json")}`);
}
