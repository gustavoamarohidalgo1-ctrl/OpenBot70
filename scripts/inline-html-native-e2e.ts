import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as telegramRenderOps } from "../src/backend/messaging/telegram/telegram-render-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "inline-html-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];
const native = telegramRenderOps.inlineHtmlNative({
  line: "Hello **world** and `code` [link](https://example.com) @12345",
  mentions: { "12345": "Ada" },
});
results.push({
  name: "inline-html",
  pass:
    native !== undefined &&
    native.includes("<b>world</b>") &&
    native.includes("<code>code</code>") &&
    native.includes('<a href="https://example.com">link</a>') &&
    native.includes('<a href="tg://user?id=12345">Ada</a>'),
  nativeUsed: native !== undefined,
});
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
  throw new Error(`${report.failed} inline html case(s) differ. See ${join(outDir, "report.json")}`);
}
