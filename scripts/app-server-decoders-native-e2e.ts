import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as appServerClientOps, freshCursorNative } from "../src/backend/app-server-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "app-server-decoders-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(
  results,
  "without-turn-context",
  parsed(
    appServerClientOps.withoutTurnContextParamsNative({
      keep: 1,
      memoryContext: { a: 1 },
      sectionTeammates: [],
      savedLogins: {},
      turnStyleReminder: "x",
    }),
  ),
  { keep: 1 },
);
push(
  results,
  "decode-turn-page",
  parsed(
    appServerClientOps.decodeTurnPageNative({
      data: [
        { id: "t1", status: "completed", startedAt: 100 },
        { id: "t2", status: 5, startedAt: "no" },
      ],
      nextCursor: "cur-1",
    }),
  ),
  { data: [{ id: "t1", status: "completed", startedAt: 100 }, { id: "t2" }], nextCursor: "cur-1" },
);
push(
  results,
  "decode-turn-page-bad",
  appServerClientOps.decodeTurnPageNative({ data: "nope" }),
  "error:Invalid Codex turn history page.",
);
push(
  results,
  "decode-item-page",
  parsed(
    appServerClientOps.decodeItemPageNative(
      {
        data: [
          {
            turnId: "t1",
            item: {
              type: "userMessage",
              content: [
                { type: "text", text: "context block" },
                { type: "text", text: "real question" },
              ],
            },
          },
        ],
        nextCursor: null,
      },
      [[true, false]],
    ),
  ),
  {
    data: [{ turnId: "t1", item: { type: "userMessage", content: [{ type: "text", text: "real question" }] } }],
    nextCursor: null,
  },
);
push(
  results,
  "to-history-fragment",
  appServerClientOps.toHistoryFragmentNative({
    turn: { id: "t1", status: "done", startedAt: 55 },
    hasStatus: true,
    hasStartedAt: true,
    items: [{ type: "agentMessage" }],
    complete: true,
    hasItemOffset: false,
    itemOffset: null,
  }),
  { turnId: "t1", status: "done", startedAt: 55, items: [{ type: "agentMessage" }], complete: true },
);
push(
  results,
  "fresh-cursor",
  freshCursorNative({ nextCursor: "c2", currentCursor: "c1", seen: ["c1"], kind: "turn" }),
  { cursor: "c2" },
);
push(
  results,
  "fresh-cursor-repeat",
  freshCursorNative({ nextCursor: "c1", currentCursor: "c0", seen: ["c1"], kind: "item" }),
  { repeat: true },
);
push(
  results,
  "redact-token",
  appServerClientOps.redactDiagnosticNative("use sk_live_1234567890abc and Bearer abcdefgh1234 end"),
  "use [redacted] and Bearer abcdefgh1234 end",
);
push(results, "redact-short", appServerClientOps.redactDiagnosticNative("sk_short stays"), "sk_short stays");
push(
  results,
  "redact-email",
  appServerClientOps.redactDiagnosticNative("mail bob.smith+x@example.co.uk please"),
  "mail [redacted-email] please",
);

const redactExpected = appServerClientOps.redactDiagnosticNative(
  "use sk_live_1234567890abc and Bearer abcdefgh1234 end",
);
push(
  results,
  "redact-ts-parity",
  appServerClientOps.redactDiagnosticNative("use sk_live_1234567890abc and Bearer abcdefgh1234 end"),
  redactExpected,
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
  throw new Error(`${report.failed} app server decoder case(s) differ. See ${join(outDir, "report.json")}`);
}
