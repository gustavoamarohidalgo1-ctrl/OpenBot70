import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as telegramUpdatesOps } from "../src/backend/messaging/telegram/telegram-updates-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "telegram-callback-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const base = {
  callbackQueryId: "q1",
  guardsOk: true,
  actorId: "555",
  threadKey: "dm",
  chatId: "100",
  platformMessageId: "42",
  data: "a:token123",
  accept: "a:",
  decline: "d:",
  stop: "s:",
};
const results: CaseResult[] = [];
function check(name: string, fields: typeof base, expected: unknown): void {
  const native = parseNative(telegramUpdatesOps.telegramCallbackEventNative(fields));
  results.push({
    name,
    pass: JSON.stringify(native) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
  });
}
check("callback-accept", base, {
  type: "action",
  callbackQueryId: "q1",
  action: {
    type: "approval",
    decision: "accept",
    token: "token123",
    actorId: "555",
    target: { platformChannelId: "100", replyThreadId: "dm:42" },
    platformMessageId: "42",
  },
});
check(
  "callback-decline",
  { ...base, data: "d:tok9" },
  {
    type: "action",
    callbackQueryId: "q1",
    action: {
      type: "approval",
      decision: "decline",
      token: "tok9",
      actorId: "555",
      target: { platformChannelId: "100", replyThreadId: "dm:42" },
      platformMessageId: "42",
    },
  },
);
check(
  "callback-stop",
  { ...base, data: "s:tok9" },
  {
    type: "action",
    callbackQueryId: "q1",
    action: {
      type: "stop",
      token: "tok9",
      actorId: "555",
      target: { platformChannelId: "100", replyThreadId: "dm:42" },
      platformMessageId: "42",
    },
  },
);
check(
  "callback-guards-fail",
  { ...base, guardsOk: false },
  {
    type: "action",
    callbackQueryId: "q1",
    action: null,
  },
);
check("callback-no-id", { ...base, callbackQueryId: "" }, null);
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
  throw new Error(`${report.failed} telegram callback case(s) differ. See ${join(outDir, "report.json")}`);
}
