import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationMessage, ConversationTurnTrace } from "@openbot/contracts/ipc";
import {
  excerptText,
  historyCursorThread,
  isHistoryBrowse,
  listCursor,
  readContent,
  readCursor,
  readListCursor,
  searchMatch,
  searchTerms,
  traceSteps,
  windowBound,
} from "../src/backend/agent/history-tools";

const outDir = join(import.meta.dir, "..", ".openbot-build", "history-format-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_HISTORY_FORMAT_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_HISTORY_FORMAT_DISABLED;
  const native = run();
  process.env.OPENBOT_HISTORY_FORMAT_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_HISTORY_FORMAT_DISABLED;
  results.push({
    name,
    pass: JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback),
  });
}

const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);

for (const [name, text] of [
  ["relative-24h", "24h"],
  ["relative-7d", "7d"],
  ["relative-5m", "5m"],
  ["relative-2w", "2w"],
  ["relative-year", "1y"],
  ["relative-five-digits", "10000h"],
  ["date-valid", "2026-01-31"],
  ["date-invalid-day", "2026-02-31"],
  ["date-invalid-month", "2026-13-01"],
  ["iso-zulu", "2026-01-15T10:30:00Z"],
  ["iso-offset", "2026-01-15T10:30:00+02:30"],
  ["iso-negative-offset", "2026-01-15T10:30:00-05:00"],
  ["iso-fraction", "2026-01-15T10:30:00.250Z"],
  ["iso-no-seconds", "2026-01-15T10:30Z"],
  ["plain-word", "hello"],
  ["too-long", "x".repeat(41)],
] as const) {
  compare(`window-${name}`, () => windowBound(text, NOW));
}

function at(second: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
}

function step(overrides: Partial<ConversationTurnTrace["steps"][number]>): ConversationTurnTrace["steps"][number] {
  return { id: "s1", kind: "tool", text: "run tests", startedAt: at(1), endedAt: at(2), ...overrides };
}

compare("trace-basic", () =>
  traceSteps({
    startedAt: at(0),
    endedAt: at(9),
    steps: [
      step({ id: "s1", command: "npm test" }),
      step({ id: "s2", text: "read file", endedAt: null }),
      step({ id: "s3", text: "boom step", failed: true, error: "exit 1" }),
      step({ id: "s4", kind: "reasoning", text: "thinking" }),
      step({ id: "s5", text: undefined }),
    ],
  }),
);
compare("trace-empty", () => traceSteps({ startedAt: at(0), endedAt: null, steps: [] }));
compare("trace-no-tool-steps", () =>
  traceSteps({
    startedAt: at(0),
    endedAt: at(9),
    steps: [step({ id: "s1", kind: "message", text: "hi" })],
  }),
);
compare("trace-limit-cut", () =>
  traceSteps({
    startedAt: at(0),
    endedAt: at(9),
    steps: Array.from({ length: 500 }, (_, index) => step({ id: `s${index}`, text: `step ${index}` })),
  }),
);

for (const [name, query] of [
  ["plain", "hello world"],
  ["quoted", '"exact phrase" other'],
  ["unterminated", '"abc def'],
  ["empty-quotes", '"" next'],
  ["mixed-case", "Hello WORLD"],
  ["quotes-mid-token", 'a"b c"d'],
  ["extra-spaces", "  spaced   out  "],
  ["only-quotes", '"""'],
] as const) {
  compare(`terms-${name}`, () => searchTerms(query));
}

compare("match-found", () => searchMatch("The quick brown Fox", ["quick", "fox"]));
compare("match-missing", () => searchMatch("hello world", ["mars"]));
compare("match-empty-terms", () => searchMatch("hello", []));
compare("match-empty-text", () => searchMatch("", ["x"]));

for (const [name, text, size] of [
  ["short", "hello world", 200],
  ["collapse-space", "a\n\n  b\t c", 200],
  ["cut-at-space", "one two three four five six", 12],
  ["cut-no-space", "abcdefghijklmnop", 8],
  ["exact-size", "12345678", 8],
  ["over-by-one", "123456789", 8],
] as const) {
  compare(`excerpt-${name}`, () => excerptText(text, size));
}

function msg(overrides: Partial<ConversationMessage>): ConversationMessage {
  return {
    id: "m1",
    author: "assistant",
    text: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    status: "completed",
    ...overrides,
  };
}

compare("content-undefined", () => readContent(undefined));
compare("content-plain", () => readContent(msg({ id: "a", text: "hi" })));
compare("content-delivery-stripped", () =>
  readContent(msg({ id: "a", delivery: { id: "d1", status: "completed", position: 1 } })),
);
compare("content-exchange-emptied", () =>
  readContent(
    msg({
      id: "a",
      exchange: {
        direction: "incoming",
        messageId: "mx",
        senderAgentId: "agent-2",
        recipientAgentIds: ["agent-1"],
        replyToMessageId: null,
        deliveries: [{ id: "d1", recipientAgentId: "agent-1", status: "completed", position: 1, error: null }],
      },
    }),
  ),
);

function b64(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

const validListCursor = b64({
  version: 1,
  list: "threads",
  after: "2026-01-01",
  last: { updatedAt: "2026-01-02T00:00:00.000Z", threadId: "t1" },
});
const validCursor = b64({
  version: 1,
  threadId: "th1",
  resetMessageId: null,
  anchorMessageId: "m1",
  query: "find me",
});
const paddedListCursor = validListCursor.padEnd(Math.ceil(validListCursor.length / 4) * 4, "=");

compare("cursor-list-encode", () =>
  listCursor("2026-01-01", { updatedAt: "2026-01-02T00:00:00.000Z", threadId: "t1" }),
);
compare("cursor-list-encode-nulls", () => listCursor(null, null));
compare("cursor-list-decode-valid", () => readListCursor(validListCursor));
compare("cursor-list-decode-padded", () => readListCursor(paddedListCursor));
compare("cursor-list-decode-version2", () =>
  readListCursor(b64({ version: 2, list: "threads", after: null, last: null })),
);
compare("cursor-list-decode-extra-key", () =>
  readListCursor(b64({ version: 1, list: "threads", after: null, last: null, extra: 1 })),
);
compare("cursor-list-decode-missing-last", () => readListCursor(b64({ version: 1, list: "threads", after: null })));
compare("cursor-list-decode-last-missing-thread", () =>
  readListCursor(b64({ version: 1, list: "threads", after: null, last: { updatedAt: "u" } })),
);
compare("cursor-list-decode-after-number", () =>
  readListCursor(b64({ version: 1, list: "threads", after: 5, last: null })),
);
compare("cursor-list-decode-garbage", () => readListCursor("!!!not-base64!!!"));
compare("cursor-list-decode-empty", () => readListCursor(""));

compare("cursor-decode-valid", () => readCursor(validCursor));
compare("cursor-decode-reset-present", () =>
  readCursor(b64({ version: 1, threadId: "th1", resetMessageId: "r1", anchorMessageId: "m2", query: null })),
);
compare("cursor-decode-empty-thread", () =>
  readCursor(b64({ version: 1, threadId: "", resetMessageId: null, anchorMessageId: "m1", query: null })),
);
compare("cursor-decode-long-thread", () =>
  readCursor(b64({ version: 1, threadId: "t".repeat(513), resetMessageId: null, anchorMessageId: "m1", query: null })),
);
compare("cursor-decode-extra-key", () =>
  readCursor(b64({ version: 1, threadId: "th1", resetMessageId: null, anchorMessageId: "m1", query: null, x: 1 })),
);
compare("cursor-decode-missing-anchor", () =>
  readCursor(b64({ version: 1, threadId: "th1", resetMessageId: null, query: null })),
);
compare("cursor-thread-valid", () => historyCursorThread(validCursor));
compare("cursor-thread-garbage", () => historyCursorThread("!!!"));
compare("cursor-thread-number", () => historyCursorThread(123));
compare("cursor-thread-oversized", () => historyCursorThread("a".repeat(5000)));
compare("browse-no-args", () => isHistoryBrowse("history_search", undefined));
compare("browse-null-args", () => isHistoryBrowse("history_search", null));
compare("browse-empty-object", () => isHistoryBrowse("history_search", {}));
compare("browse-with-query", () => isHistoryBrowse("history_search", { query: "x" }));
compare("browse-with-task", () => isHistoryBrowse("history_search", { taskId: "t1" }));
compare("browse-other-tool", () => isHistoryBrowse("history_read", {}));
compare("browse-string-args", () => isHistoryBrowse("history_search", "args"));

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} history format case(s) differ. See ${join(outDir, "report.json")}`);
}
