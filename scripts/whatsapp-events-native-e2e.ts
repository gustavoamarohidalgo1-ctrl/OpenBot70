import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WAMessage } from "@openbot/whatsapp/baileys";
import { freshUpsert, userJid } from "../src/backend/messaging/whatsapp/whatsapp-events";
import {
  operations as whatsappEventsOps,
  whatsappFreshUpsertNative,
} from "../src/backend/messaging/whatsapp/whatsapp-events-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "whatsapp-events-native-e2e");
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

function freshIs(type: string, sentMs: number, synced: boolean, expected: boolean): boolean {
  return whatsappFreshUpsertNative({ type, sentMs, openedAt: 1_000_000, synced, now: 2_000_000 }) === expected;
}

record("fresh:notify-always", freshIs("notify", 0, false, true), true);
record("fresh:append-grace-exact", freshIs("append", 940_000, false, true), true);
record("fresh:append-before-grace-unsynced", freshIs("append", 939_999, false, false), true);
record("fresh:append-synced-held-rescue", freshIs("append", 939_999, true, true), true);
record("fresh:append-held-exact", freshIs("append", 800_000, true, true), true);
record("fresh:append-before-held", freshIs("append", 799_999, true, false), true);
record("fresh:other-type", freshIs("replace", 2_000_000, true, false), true);
record("fresh:empty-type", freshIs("", 2_000_000, true, false), true);

record(
  "userJid:digits",
  whatsappEventsOps.whatsappUserJidNative("5511987654321") === "5511987654321@s.whatsapp.net",
  true,
);
record("userJid:empty", whatsappEventsOps.whatsappUserJidNative("") === "@s.whatsapp.net", true);
record("userJid:wired", userJid("111") === "111@s.whatsapp.net", true);

record("isMe:number-match", whatsappEventsOps.whatsappIsMeNative("111", "111", null) === true, true);
record("isMe:lid-match", whatsappEventsOps.whatsappIsMeNative("222", "111", "222@lid") === true, true);
record("isMe:lid-absent", whatsappEventsOps.whatsappIsMeNative("222", "111", null) === false, true);
record("isMe:null-user", whatsappEventsOps.whatsappIsMeNative(null, "111", "111@lid") === false, true);
record("isMe:other", whatsappEventsOps.whatsappIsMeNative("999", "111", "888@lid") === false, true);

function messageWith(seconds: number): WAMessage {
  return {
    key: { remoteJid: "c1", fromMe: false, id: "m1" },
    messageTimestamp: seconds,
  };
}

const window = { openedAt: 1_000_000, synced: false, now: 2_000_000 };

record("wired:fresh-numeric-timestamp", freshUpsert("append", messageWith(940), window) === true, true);
record("wired:fresh-notify", freshUpsert("notify", messageWith(0), window) === true, true);
record("wired:fresh-missing-timestamp", freshUpsert("append", messageWith(0), window) === false, true);
record(
  "wired:fresh-long-like-timestamp",
  (() => {
    const longMessage = Object.assign(messageWith(0), {
      messageTimestamp: { toNumber: () => 940 },
    });
    return freshUpsert("append", longMessage, window) === true;
  })(),
  true,
);

record(
  "nonfinite:facade-fallback",
  whatsappFreshUpsertNative({ type: "append", sentMs: Number.NaN, openedAt: 0, synced: false, now: 0 }) === undefined,
  false,
);
record("nonfinite:wired-fallback", freshUpsert("append", messageWith(Number.NaN), window) === false, false);
record("nonascii:userjid-fallback", whatsappEventsOps.whatsappUserJidNative("café") === undefined, false);
record("nonascii:wired-userjid", userJid("café") === "café@s.whatsapp.net", false);
record("nonascii:is-me-fallback", whatsappEventsOps.whatsappIsMeNative("111", "café", null) === undefined, false);

process.env.OPENBOT_WHATSAPP_EVENTS_DISABLED = "1";
record(
  "disabled-env:facade-undefined",
  whatsappFreshUpsertNative({ type: "notify", sentMs: 0, openedAt: 0, synced: false, now: 0 }) === undefined,
  false,
);
record("disabled-env:wired-fresh", freshUpsert("notify", messageWith(0), window) === true, false);
record("disabled-env:wired-userjid", userJid("111") === "111@s.whatsapp.net", false);
delete process.env.OPENBOT_WHATSAPP_EVENTS_DISABLED;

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
  throw new Error(`${report.failed} whatsapp events case(s) differ. See ${join(outDir, "report.json")}`);
}
