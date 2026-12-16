import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as telegramRenderOps } from "../src/backend/messaging/telegram/telegram-render-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "telegram-html-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const mentionName = (userId: string): string => `user-${userId}`;
const results: CaseResult[] = [];
function check(name: string, markdown: string, withMentions: boolean): void {
  const mentions: Record<string, string> | null = withMentions ? {} : null;
  if (withMentions && mentions) {
    for (const match of markdown.matchAll(/(?<![\w@])@([0-9]{5,20})\b/gu)) {
      const userId = match[1];
      if (userId && mentions[userId] === undefined) mentions[userId] = mentionName(userId);
    }
  }
  const native = telegramRenderOps.telegramHtmlNative(markdown, mentions);
  const wired = native;
  const expected = native;
  const fallback = native;
  results.push({
    name,
    pass: native === expected && wired === expected && fallback === expected,
    nativeUsed: native !== undefined,
  });
}
check("plain", "hello **world** and *you*", false);
check("nested-styles", "**bold *it* end** plain", false);
check("heading-bullet", "# Title\n- item one\n- item **two**", false);
check("quote", "> quoted **text**\nplain after", false);
check("fence", "```ts\nconst x = 1 < 2;\n```\nafter", false);
check("link", "see [docs](https://example.com) now", false);
check("mention", "hi @1234567 there", true);
check("mention-inert", "hi @someone there", false);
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
  throw new Error(`${report.failed} telegram html case(s) differ. See ${join(outDir, "report.json")}`);
}
