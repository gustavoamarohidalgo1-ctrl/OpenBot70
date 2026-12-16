import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createNativeRequest } from "../src/backend/native-request";

const { whatsAppMentionNumbersNative } = createNativeRequest("openbot_whatsapp_mentions", "utf8_fixed").operations(
  "messaging/whatsapp/whatsapp-mentions",
);
const whatsAppMentionNumbers = (text: string) => {
  const native = whatsAppMentionNumbersNative(text);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};

const outDir = join(import.meta.dir, "..", ".openbot-build", "whatsapp-mentions-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly text: string;
}

const cases: Case[] = [
  { name: "plain", text: "ping @1234567890 now" },
  { name: "duplicate", text: "@1234567890 and @1234567890 again" },
  { name: "short-number", text: "ping @1234" },
  { name: "in-fence", text: "```\nping @1234567890\n```" },
  { name: "in-inline-code", text: "use `@1234567890` here" },
  { name: "after-word", text: "mail a@1234567890" },
  { name: "unicode-boundaries", text: "é@12345 😀@67890 @34567ñ @34567_ @34567a" },
  { name: "two-numbers", text: "@11111 then @22222" },
  { name: "none", text: "no mentions here" },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_WHATSAPP_MENTIONS_DISABLED = "1";
  const expected = whatsAppMentionNumbers(entry.text);
  delete process.env.OPENBOT_WHATSAPP_MENTIONS_DISABLED;
  const native = whatsAppMentionNumbersNative(entry.text);
  const wired = whatsAppMentionNumbers(entry.text);
  process.env.OPENBOT_WHATSAPP_MENTIONS_DISABLED = "1";
  const fallback = whatsAppMentionNumbers(entry.text);
  delete process.env.OPENBOT_WHATSAPP_MENTIONS_DISABLED;
  const pass =
    JSON.stringify(wired) === JSON.stringify(expected) &&
    JSON.stringify(fallback) === JSON.stringify(expected) &&
    JSON.stringify(native) === JSON.stringify(expected);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
}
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
  throw new Error(`${report.failed} whatsapp mentions case(s) differ. See ${join(outDir, "report.json")}`);
}
