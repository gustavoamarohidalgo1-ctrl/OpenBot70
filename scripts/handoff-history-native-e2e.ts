import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HANDOFF_END, HANDOFF_START } from "../src/backend/agent/delivery-content";
import { handoffHasHistory, unsentHandoff } from "../src/backend/agent/handoff-history";
import { handoffHasHistoryNative, unsentHandoffNative } from "../src/backend/agent/handoff-history-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "handoff-history-native-e2e");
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

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const MARKER = "\n\n--- routine run in its own session (also in the conversation history) ---\n";
const NEW_CHAT_NOTE =
  "A new chat started. Messages from before it are not in your context. Do not bring them up yourself. When the user refers to earlier work, find it with openbot.history_search.";
const NEW_CHAT_ONLY = [HANDOFF_START, NEW_CHAT_NOTE].join("\n\n");
const constants = { start: HANDOFF_START, end: HANDOFF_END, marker: MARKER };

function packet(history: string, digests: string[] = []): string {
  return `${[history, ...digests].join(MARKER)}\n${`\n${HANDOFF_END}`}`;
}

const unsentCases: Array<{
  name: string;
  current: string;
  sent: string | undefined;
  nativeExpected: boolean;
}> = [
  { name: "equal", current: packet("History", ["d1"]), sent: packet("History", ["d1"]), nativeExpected: true },
  { name: "sent-undefined-packet", current: packet("History", ["d1"]), sent: undefined, nativeExpected: true },
  { name: "sent-undefined-plain", current: "plain text", sent: undefined, nativeExpected: true },
  { name: "current-not-packet", current: "plain text", sent: packet("History", ["d1"]), nativeExpected: true },
  {
    name: "histories-differ",
    current: packet("History A", ["d1"]),
    sent: packet("History B", ["d1"]),
    nativeExpected: true,
  },
  {
    name: "extra-digest",
    current: packet("History", ["d1", "d2"]),
    sent: packet("History", ["d1"]),
    nativeExpected: true,
  },
  {
    name: "multiple-unsent",
    current: packet("History", ["d1", "d2", "d3"]),
    sent: packet("History", ["d1"]),
    nativeExpected: true,
  },
  {
    name: "no-new-digests",
    current: packet("History", ["d1"]),
    sent: packet("History", ["d1", "d2"]),
    nativeExpected: true,
  },
  {
    name: "digest-reordered",
    current: packet("History", ["d2", "d1"]),
    sent: packet("History", ["d1"]),
    nativeExpected: true,
  },
  {
    name: "duplicate-digests",
    current: packet("History", ["d1", "d1"]),
    sent: packet("History", []),
    nativeExpected: true,
  },
  {
    name: "empty-digest",
    current: packet("History", [""]),
    sent: packet("History", []),
    nativeExpected: true,
  },
  {
    name: "start-history",
    current: packet(HANDOFF_START, ["d1"]),
    sent: packet(HANDOFF_START, []),
    nativeExpected: true,
  },
  {
    name: "sent-plain-start-history",
    current: packet(HANDOFF_START, ["d1"]),
    sent: "hello",
    nativeExpected: true,
  },
  {
    name: "wrong-start",
    current: `Other history\n\n${HANDOFF_END}`,
    sent: packet("History", []),
    nativeExpected: true,
  },
  {
    name: "missing-packet-end",
    current: `${HANDOFF_START}\n\nbody without end`,
    sent: packet(HANDOFF_START, []),
    nativeExpected: true,
  },
  {
    name: "trailing-after-end",
    current: `${packet("History", ["d1"])}  `,
    sent: packet("History", []),
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    current: packet("History", ["café digest"]),
    sent: packet("History", []),
    nativeExpected: false,
  },
];

for (const entry of unsentCases) {
  process.env.OPENBOT_HANDOFF_HISTORY_DISABLED = "1";
  const expected = unsentHandoff(entry.current, entry.sent);
  delete process.env.OPENBOT_HANDOFF_HISTORY_DISABLED;
  const actual = unsentHandoff(entry.current, entry.sent);
  const native = unsentHandoffNative(entry.current, entry.sent, constants);
  record(
    `unsent:${entry.name}`,
    same(actual, expected) && (entry.nativeExpected ? same(native, expected ?? null) : native === undefined),
    native !== undefined,
  );
}

const historyCases: Array<{ name: string; handoff: string; nativeExpected: boolean }> = [
  { name: "start-only", handoff: packet(HANDOFF_START, []), nativeExpected: true },
  { name: "real-history", handoff: packet("Real history", []), nativeExpected: true },
  { name: "new-chat-only", handoff: packet(NEW_CHAT_ONLY, []), nativeExpected: true },
  { name: "new-chat-with-digest", handoff: packet(NEW_CHAT_ONLY, ["d1"]), nativeExpected: true },
  { name: "plain-text", handoff: "plain text", nativeExpected: true },
  { name: "empty", handoff: "", nativeExpected: true },
  { name: "trailing-after-end", handoff: `${packet("Real history", [])}  `, nativeExpected: true },
  {
    name: "trailing-ws-inside",
    handoff: `Real history   \n\n${HANDOFF_END}`,
    nativeExpected: true,
  },
  {
    name: "digests-present",
    handoff: packet("Real history", ["d1", "d2"]),
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    handoff: packet("Café history", []),
    nativeExpected: false,
  },
];

for (const entry of historyCases) {
  process.env.OPENBOT_HANDOFF_HISTORY_DISABLED = "1";
  const expected = handoffHasHistory(entry.handoff);
  delete process.env.OPENBOT_HANDOFF_HISTORY_DISABLED;
  const actual = handoffHasHistory(entry.handoff);
  const native = handoffHasHistoryNative(entry.handoff, { ...constants, newChatOnly: NEW_CHAT_ONLY });
  record(
    `has-history:${entry.name}`,
    actual === expected && (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

process.env.OPENBOT_HANDOFF_HISTORY_DISABLED = "1";
const disabledExpected = unsentHandoff(packet("History", ["d2"]), packet("History", ["d1"]));
const disabledFacade = unsentHandoff(packet("History", ["d2"]), packet("History", ["d1"]));
const disabledNative = unsentHandoffNative(packet("History", ["d2"]), packet("History", ["d1"]), constants);
delete process.env.OPENBOT_HANDOFF_HISTORY_DISABLED;
record("disabled:facade-fallback", same(disabledFacade, disabledExpected) && disabledNative === undefined, false);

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
  throw new Error(`${report.failed} handoff history case(s) differ. See ${join(outDir, "report.json")}`);
}
