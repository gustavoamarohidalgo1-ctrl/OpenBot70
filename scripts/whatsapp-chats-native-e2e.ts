import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type MenuPost, WhatsAppChatState } from "../src/backend/messaging/whatsapp/whatsapp-chats";
import {
  callNative,
  indexResult,
  type WhatsAppHistoryEntryNative,
  type WhatsAppMenuEntryNative,
  whatsappMapEvictionsNative,
  whatsappMatchIndexNative,
  whatsappRecentIndicesNative,
  whatsappRecentKeepNative,
  whatsappTrimmedNameNative,
} from "../src/backend/messaging/whatsapp/whatsapp-chats-native";
import type { NativeRecord } from "../src/backend/native-request";

function whatsappLatestMenuIndexNative(
  menus: readonly WhatsAppMenuEntryNative[],
  chatJid: string,
  threadKey: string,
): number | undefined {
  if (typeof chatJid !== "string" || typeof threadKey !== "string" || !Array.isArray(menus)) return undefined;
  for (const menu of menus) {
    if (typeof menu.chatJid !== "string" || typeof menu.threadKey !== "string") return undefined;
  }
  return indexResult(callNative.decode("messagingWhatsAppMatch", { op: "latestMenuIndex", menus, chatJid, threadKey }));
}

function safeIndices(indices: number[] | undefined) {
  return indices?.every(Number.isSafeInteger) ? indices : undefined;
}

function whatsappHistoryIndicesNative(
  input: NativeRecord<"WhatsappHistoryIndicesInput", [WhatsAppHistoryEntryNative]>,
): number[] | undefined {
  if (typeof input.chatJid !== "string" || typeof input.threadKey !== "string") return undefined;
  if (input.afterId !== null && typeof input.afterId !== "string") return undefined;
  if (typeof input.beforeId !== "string" || !Array.isArray(input.entries)) return undefined;
  for (const entry of input.entries) {
    if (typeof entry.id !== "string" || typeof entry.chatJid !== "string" || typeof entry.threadKey !== "string") {
      return undefined;
    }
  }
  return safeIndices(callNative.decode("messagingChatIndices", { op: "historyIndices", ...input }));
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "whatsapp-chats-native-e2e");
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

record("trimmed:null", whatsappTrimmedNameNative(null) === null, true);
record("trimmed:undefined-null", whatsappTrimmedNameNative(undefined) === null, true);
record("trimmed:spaces", whatsappTrimmedNameNative("  Ada Lovelace  ") === "Ada Lovelace", true);
record("trimmed:blank-null", whatsappTrimmedNameNative("   ") === null, true);
record("trimmed:long-slice", whatsappTrimmedNameNative("x".repeat(300)) === "x".repeat(256), true);
record("trimmed:tabs-newlines", whatsappTrimmedNameNative("\t\n hello \r") === "hello", true);

record(
  "recentKeep:new",
  JSON.stringify(
    whatsappRecentKeepNative(
      [
        { id: "1", chatJid: "c1" },
        { id: "2", chatJid: "c2" },
      ],
      "3",
      "c1",
    ),
  ) === '{"keep":true,"shifted":false}',
  true,
);
record(
  "recentKeep:duplicate-composite",
  JSON.stringify(
    whatsappRecentKeepNative(
      [
        { id: "1", chatJid: "c1" },
        { id: "2", chatJid: "c2" },
      ],
      "1",
      "c1",
    ),
  ) === '{"keep":false,"shifted":false}',
  true,
);
record(
  "recentKeep:same-id-other-chat",
  whatsappRecentKeepNative([{ id: "1", chatJid: "c1" }], "1", "c2")?.keep === true,
  true,
);
{
  const full = Array.from({ length: 200 }, (_unused, index) => ({ id: String(index), chatJid: "c" }));
  const shifted = whatsappRecentKeepNative(full, "200", "c");
  record("recentKeep:shift-at-cap", shifted?.keep === true && shifted.shifted === true, true);
  const duplicate = whatsappRecentKeepNative(full, "0", "c");
  record("recentKeep:duplicate-at-cap", duplicate?.keep === false && duplicate.shifted === false, true);
}

const historyEntries = [
  { id: "10", chatJid: "c1", threadKey: "t1" },
  { id: "11", chatJid: "c2", threadKey: "t1" },
  { id: "12", chatJid: "c1", threadKey: "t2" },
  { id: "13", chatJid: "c1", threadKey: "t1" },
  { id: "14", chatJid: "c1", threadKey: "t1" },
];

function historyIs(afterId: string | null, beforeId: string, expected: number[]): boolean {
  return (
    JSON.stringify(
      whatsappHistoryIndicesNative({ entries: historyEntries, chatJid: "c1", threadKey: "t1", afterId, beforeId }),
    ) === JSON.stringify(expected)
  );
}

record("history:before-bound", historyIs(null, "14", [0, 3]), true);
record("history:after-and-before", historyIs("10", "14", [3]), true);
record("history:after-missing-starts-beginning", historyIs("99", "14", [0, 3]), true);
record("history:before-missing-to-end", historyIs("10", "99", [3, 4]), true);
record("history:before-first-empty", historyIs(null, "10", []), true);
record("history:after-equals-before-empty", historyIs("13", "13", []), true);
record(
  "history:thread-filter",
  JSON.stringify(
    whatsappHistoryIndicesNative({
      entries: historyEntries,
      chatJid: "c1",
      threadKey: "t2",
      afterId: null,
      beforeId: "99",
    }),
  ) === "[2]",
  true,
);

const recentEntries = [
  { chatJid: "c1", threadKey: "t1", filterMatch: true },
  { chatJid: "c2", threadKey: "t1", filterMatch: true },
  { chatJid: "c1", threadKey: "t2", filterMatch: true },
  { chatJid: "c1", threadKey: "t1", filterMatch: false },
  { chatJid: "c1", threadKey: "t1", filterMatch: true },
];

function recentIs(threadKey: string | null, limit: number, expected: number[]): boolean {
  return (
    JSON.stringify(whatsappRecentIndicesNative({ entries: recentEntries, chatJid: "c1", threadKey, limit })) ===
    JSON.stringify(expected)
  );
}

record("recent:last-two", recentIs("t1", 2, [0, 4]), true);
record("recent:limit-over-keeps-all", recentIs("t1", 10, [0, 4]), true);
record("recent:zero-limit-keeps-all", recentIs("t1", 0, [0, 4]), true);
record("recent:negative-limit-slices", recentIs("t1", -1, [4]), true);
record("recent:null-thread-last-one", recentIs(null, 1, [4]), true);
record(
  "recent:float-limit-fallback",
  whatsappRecentIndicesNative({ entries: recentEntries, chatJid: "c1", threadKey: "t1", limit: 1.5 }) === undefined,
  false,
);

record("evict:under-cap", JSON.stringify(whatsappMapEvictionsNative(["1", "2"], "3", 200)) === "[]", true);
record(
  "evict:at-menu-cap",
  JSON.stringify(
    whatsappMapEvictionsNative(
      Array.from({ length: 200 }, (_unused, index) => String(index + 1)),
      "201",
      200,
    ),
  ) === '["1"]',
  true,
);
record(
  "evict:re-remember-newest",
  JSON.stringify(whatsappMapEvictionsNative(["1", "2", "3"], "1", 200)) === "[]",
  true,
);
record(
  "evict:over-by-two",
  JSON.stringify(whatsappMapEvictionsNative(["1", "2", "3", "4"], "5", 3)) === '["1","2"]',
  true,
);

const matchEntries = [
  { id: "1", chatJid: "c1", authorId: "a1" },
  { id: "2", chatJid: "c1", authorId: "a1" },
  { id: "2", chatJid: "c1", authorId: "a2" },
];
record("match:second-author", whatsappMatchIndexNative(matchEntries, "c1", "2", "a2") === 2, true);
record("match:first-author", whatsappMatchIndexNative(matchEntries, "c1", "2", "a1") === 1, true);
record("match:missing-author", whatsappMatchIndexNative(matchEntries, "c1", "2", "a9") === -1, true);
record("match:missing-chat", whatsappMatchIndexNative(matchEntries, "c9", "2", "a1") === -1, true);

record(
  "latestMenu:last-match",
  whatsappLatestMenuIndexNative(
    [
      { chatJid: "c1", threadKey: "t1" },
      { chatJid: "c2", threadKey: "t1" },
      { chatJid: "c1", threadKey: "t1" },
    ],
    "c1",
    "t1",
  ) === 2,
  true,
);
record("latestMenu:none", whatsappLatestMenuIndexNative([{ chatJid: "c1", threadKey: "t1" }], "c9", "t1") === -1, true);

interface RecentFixture {
  id: string;
  authorName: string;
  text: string;
  sentAt: string;
  chatJid: string;
  threadKey: string;
  authorId: string;
}

function recentMessage(id: string, chatJid: string, threadKey: string, text: string, authorId: string): RecentFixture {
  return { id, authorName: "Ada", text, sentAt: "2026-01-01T00:00:00.000Z", chatJid, threadKey, authorId };
}

{
  const state = new WhatsAppChatState();
  state.rememberName("u1", "  Ada  ");
  state.rememberName("u1", "   ");
  state.rememberName("u2", null);
  record("wired:name-trimmed-and-kept", state.name("u1") === "Ada" && state.name("u2") === null, true);
  state.rememberGroup("g@g.us", "  Team  ");
  record("wired:group-name", state.groupName("g@g.us") === "Team", true);
  state.rememberMessage(recentMessage("m1", "c1", "t1", "one", "a1"));
  state.rememberMessage(recentMessage("m1", "c1", "t1", "dup", "a1"));
  state.rememberMessage(recentMessage("m1", "c2", "t1", "other chat", "a1"));
  state.rememberMessage(recentMessage("m3", "c1", "t1", "needle here", "a2"));
  record(
    "wired:history-window",
    JSON.stringify(state.history("c1", "t1", null, "m3").map((item) => item.id)) === '["m1"]',
    true,
  );
  record(
    "wired:recent-authored",
    JSON.stringify(state.recent("c1", "t1", 10).map((item) => item.id)) === '["m1","m3"]' &&
      state.recent("c1", "t1", 10)[0]?.authorId === "a1",
    true,
  );
  record(
    "wired:recent-filter-query",
    JSON.stringify(state.recent("c1", "t1", 10, { query: "needle" }).map((item) => item.id)) === '["m3"]',
    true,
  );
  state.editMessage("c1", "m1", "a9", "wrong author");
  state.editMessage("c1", "m1", "a1", "edited");
  record("wired:edit-message", state.history("c1", "t1", null, "zz")[0]?.text === "edited", true);
  state.forgetMessage("c1", "m1", "a9");
  state.forgetMessage("c1", "m1", "a1");
  record(
    "wired:forget-message",
    JSON.stringify(state.history("c1", "t1", null, "zz").map((item) => item.id)) === '["m3"]',
    true,
  );
}

{
  const state = new WhatsAppChatState();
  for (let index = 0; index <= 200; index += 1) {
    state.rememberMessage(recentMessage(String(index), "c", "t", `msg-${index}`, "a"));
  }
  const recent = state.recent("c", "t", 300);
  record(
    "wired:recent-shift-at-cap",
    recent.length === 200 && recent[0]?.id === "1" && recent[recent.length - 1]?.id === "200",
    true,
  );
  for (let index = 0; index <= 500; index += 1) {
    state.rememberKey(`k${index}`, { fromMe: false, participant: null, text: "x" });
  }
  record("wired:key-eviction-at-cap", state.keyOf("k0") === null && state.keyOf("k500")?.text === "x", true);
  const menu: MenuPost = {
    chatJid: "c1",
    threadKey: "t1",
    buttons: [{ action: "accept", label: "OK", token: "tok" }],
  };
  for (let index = 0; index <= 200; index += 1) {
    state.rememberMenu(`mm${index}`, menu);
  }
  record(
    "wired:menu-eviction-and-latest",
    state.menu("mm0") === null && state.menu("mm200") !== null && state.latestMenu("c1", "t1")?.messageId === "mm200",
    true,
  );
  state.forgetMenu("mm200");
  record(
    "wired:latest-after-forget",
    state.latestMenu("c1", "t1")?.messageId === "mm199" && state.latestMenu("c9", "t1") === null,
    true,
  );
}

record("nonascii:trimmed-fallback", whatsappTrimmedNameNative("café") === undefined, false);
record(
  "nonascii:wired-name-kept",
  (() => {
    const state = new WhatsAppChatState();
    state.rememberName("u9", "café");
    return state.name("u9") === "café";
  })(),
  false,
);
record("nonascii:recent-keep-fallback", whatsappRecentKeepNative([], "café", "c1") === undefined, false);

process.env.OPENBOT_WHATSAPP_CHATS_DISABLED = "1";
record("disabled-env:facade-undefined", whatsappTrimmedNameNative(" Ada ") === undefined, false);
record(
  "disabled-env:wired-name",
  (() => {
    const state = new WhatsAppChatState();
    state.rememberName("u1", " Ada ");
    return state.name("u1") === "Ada";
  })(),
  false,
);
record(
  "disabled-env:wired-history",
  (() => {
    const state = new WhatsAppChatState();
    state.rememberMessage(recentMessage("m1", "c1", "t1", "one", "a1"));
    return state.history("c1", "t1", null, "zz").length === 1;
  })(),
  false,
);
delete process.env.OPENBOT_WHATSAPP_CHATS_DISABLED;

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
  throw new Error(`${report.failed} whatsapp chats case(s) differ. See ${join(outDir, "report.json")}`);
}
