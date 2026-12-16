import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodeHistoryItemEntry,
  decodeHistoryTurn,
  decodeItemHistoryPage,
  decodeTurnHistoryPage,
  holdsOnlyAbandoned,
  parseDaemonState,
  toHistoryFragment,
  withoutTurnContextParams,
} from "../src/backend/codex-daemon-client";
import {
  operations as codexDaemonOps,
  decodeHistoryItemEntryNative,
  decodeItemHistoryPageNative,
} from "../src/backend/codex-daemon-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "codex-daemon-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

const stateValue = {
  running: true,
  liveTurns: [{ id: "live-1" }],
  openTurns: ["turn-1", "turn-2"],
  threadWork: 2,
  abandoned: [{ threadId: "thread-9", at: 12345 }],
};

const results: CaseResult[] = [];
push(results, "parse-state", parsed(codexDaemonOps.parseDaemonStateNative(stateValue)), parseDaemonState(stateValue));
push(
  results,
  "parse-state-null",
  codexDaemonOps.parseDaemonStateNative({ running: "yes" }),
  parseDaemonState({ running: "yes" }),
);
const state = parseDaemonState(stateValue);
if (state) {
  push(
    results,
    "holds-only-abandoned-false",
    codexDaemonOps.holdsOnlyAbandonedNative(state),
    holdsOnlyAbandoned(state),
  );
}
push(
  results,
  "holds-only-abandoned-true",
  codexDaemonOps.holdsOnlyAbandonedNative({
    running: true,
    liveTurns: [],
    openTurns: [],
    threadWork: 0,
    abandoned: [{ threadId: "t", at: 1 }],
  }),
  holdsOnlyAbandoned({
    running: true,
    liveTurns: [],
    openTurns: [],
    threadWork: 0,
    abandoned: [{ threadId: "t", at: 1 }],
  }),
);
push(
  results,
  "without-turn-context",
  parsed(
    codexDaemonOps.withoutTurnContextParamsNative({
      keep: 1,
      memoryContext: "x",
      sectionTeammates: "y",
      savedLogins: "z",
      turnStyleReminder: "w",
      other: [1, 2],
    }),
  ),
  withoutTurnContextParams({
    keep: 1,
    memoryContext: "x",
    sectionTeammates: "y",
    savedLogins: "z",
    turnStyleReminder: "w",
    other: [1, 2],
  }),
);

const turnPage = {
  data: [{ id: "turn-1", status: "completed", startedAt: 111 }, { id: "turn-2" }],
  nextCursor: "cursor-2",
};
push(
  results,
  "turn-page",
  parsed(codexDaemonOps.decodeTurnHistoryPageNative(turnPage)),
  decodeTurnHistoryPage(turnPage),
);
push(
  results,
  "history-turn",
  parsed(codexDaemonOps.decodeHistoryTurnNative({ id: "turn-9", status: "inProgress", startedAt: 5 })),
  decodeHistoryTurn({ id: "turn-9", status: "inProgress", startedAt: 5 }),
);

const itemEntry = {
  turnId: "turn-1",
  item: {
    type: "userMessage",
    id: "item-1",
    content: [
      { type: "text", text: "<openbot_saved_memories>\nsecret context" },
      { type: "text", text: "real user text" },
      { type: "text", text: "<openbot_saved_memories>\nlast stays" },
    ],
  },
};
push(results, "item-entry", parsed(decodeHistoryItemEntryNative(itemEntry)), decodeHistoryItemEntry(itemEntry));
const itemPage = { data: [itemEntry], nextCursor: null };
push(results, "item-page", parsed(decodeItemHistoryPageNative(itemPage)), decodeItemHistoryPage(itemPage));

const turn = { id: "turn-1", status: "completed", startedAt: 111 };
const items: { type: string; id: string; text: string }[] = [{ type: "agentMessage", id: "m1", text: "hi" }];
push(
  results,
  "history-fragment",
  parsed(codexDaemonOps.toHistoryFragmentNative({ turn, items, complete: true, itemOffset: 2 })),
  toHistoryFragment(turn, items, true, 2),
);
push(
  results,
  "history-fragment-minimal",
  parsed(
    codexDaemonOps.toHistoryFragmentNative({ turn: { id: "turn-2" }, items: [], complete: false, itemOffset: null }),
  ),
  toHistoryFragment({ id: "turn-2" }, [], false),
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
  throw new Error(`${report.failed} codex daemon case(s) differ. See ${join(outDir, "report.json")}`);
}
