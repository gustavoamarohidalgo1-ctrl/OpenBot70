import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  boundedContextNative,
  directPlaceNative,
  refusalSnapshotNative,
} from "../src/backend/messaging/messaging-prompt-text-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "messaging-prompt-text-2-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: JSON.stringify(native) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
  });
}
const contextMessages = [
  { id: "1", authorName: "Ann", text: "first" },
  { id: "2", authorName: "Bob", text: "second" },
  { id: "3", authorName: "Cat", text: "third" },
];
check("bounded-keeps-last-two", parseNative(boundedContextNative(contextMessages, 30, 20)), [
  { id: "2", authorName: "Bob", text: "second" },
  { id: "3", authorName: "Cat", text: "third" },
]);
check("bounded-empty", parseNative(boundedContextNative([], 30, 12000)), []);
check("bounded-count-limit", parseNative(boundedContextNative(contextMessages, 1, 12000)), [
  { id: "3", authorName: "Cat", text: "third" },
]);
check(
  "direct-place-owner",
  directPlaceNative(true, "group chat"),
  "Place: a direct chat between this person and the OpenBot user, on the OpenBot user's personal group chat. The person writes to the OpenBot user, not to you.",
);
check("direct-place-other", directPlaceNative(false, "group chat"), "Place: a direct message to you.");
check(
  "refusal-snapshot",
  parseNative(
    refusalSnapshotNative({
      whatsappRefusedCode: "no-account",
      isError: true,
      message: "boom",
      discordCode: null,
      telegramCode: 429,
      telegramMessage: null,
      apiCode: 429,
      noAccountText: "sent nothing",
    }),
  ),
  {
    whatsappRefusedCode: "no-account",
    isError: true,
    message: "boom",
    discordCode: null,
    telegramCode: 429,
    telegramMessage: null,
    apiCode: 429,
    noAccountText: "sent nothing",
  },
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
  throw new Error(`${report.failed} messaging prompt text 2 case(s) differ. See ${join(outDir, "report.json")}`);
}
