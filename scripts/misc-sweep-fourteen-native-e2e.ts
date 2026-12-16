import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as channelStoreOps } from "../src/backend/channel-store-native";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";
import { readTableNamesNative } from "../src/backend/migration-harness-native";
import type { NativeRecord } from "../src/backend/native-request";
import { nativeAdapter } from "../src/backend/native-request";
import {
  assertQuickCheckNative,
  callNative as callDatabaseSchema,
} from "../src/backend/openbot-database-schema-native";
import { eventWithDataFileNative } from "../src/backend/webhook-trigger-native";
import { operations as workflowAnswersOps } from "../src/backend/workflows/workflow-answers-native";

const callNative = nativeAdapter("conversation-snapshots");

function isClaudeNarrationNative(fields: NativeRecord<"IsClaudeNarrationInput">): boolean | undefined {
  const result = callNative({ op: "isClaudeNarration", ...fields });
  return result?.value === "true" ? true : result?.value === "false" ? false : undefined;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-fourteen-native-e2e");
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
  "run-input-problems-missing",
  parsed(
    workflowAnswersOps.runInputProblemsNative({
      fieldsEmpty: false,
      recordPresent: false,
      fieldsJoined: "color, size",
      problems: [],
    }),
  ),
  [{ name: "color, size", problem: "json" }],
);
push(
  results,
  "run-input-problems-ok",
  parsed(
    workflowAnswersOps.runInputProblemsNative({
      fieldsEmpty: false,
      recordPresent: true,
      fieldsJoined: "color",
      problems: [],
    }),
  ),
  [],
);
push(
  results,
  "event-with-data-file",
  eventWithDataFileNative(
    { id: "evt-1", data: { secret: true }, kind: "push" },
    { path: "/tmp/data.json", bytes: 42, preview: '{"x":1}' },
    '{"x":1}',
  ),
  [
    JSON.stringify({ id: "evt-1", kind: "push", dataFile: "/tmp/data.json", dataBytes: 42 }),
    "The data is too large for this message. It is the JSON in the file /tmp/data.json. Read that file for all of the data. The data starts with:",
    '{"x":1}',
  ],
);
push(results, "parsed-json-column-value", channelStoreOps.parsedJsonColumnNative(true, true), "value");
push(results, "parsed-json-column-fallback", channelStoreOps.parsedJsonColumnNative(false, false), "fallback");
push(
  results,
  "thread-config-key",
  claudeHelpersOps.threadConfigKeyNative({ model: "sonnet", effort: "high", temp: 1 }, false),
  JSON.stringify([
    ["effort", null],
    ["model", null],
    ["temp", 1],
  ]),
);
push(
  results,
  "message-tool-calls",
  parsed(
    claudeHelpersOps.messageToolCallsNative({
      content: [
        { type: "tool_use", id: "t1", name: "search", input: { q: "x" } },
        { type: "text", text: "hi" },
        { type: "tool_use", id: "", name: "skip", input: {} },
      ],
    }),
  ),
  [{ id: "t1", name: "search", input: { q: "x" } }],
);
push(
  results,
  "is-claude-narration",
  isClaudeNarrationNative({ author: "assistant", itemType: "commentary", hasTurnId: true, isReasoning: false }),
  true,
);
push(
  results,
  "is-claude-narration-reasoning",
  isClaudeNarrationNative({ author: "assistant", itemType: "commentary", hasTurnId: true, isReasoning: true }),
  false,
);
push(
  results,
  "fk-violations",
  callDatabaseSchema({
    op: "readForeignKeyViolations",
    rows: [
      { table: "child", parent: "parent" },
      { table: "child", parent: "parent" },
      { table: "grandchild", parent: "child" },
    ],
  })?.value,
  [
    ["child -> parent", 2],
    ["grandchild -> child", 1],
  ],
);
push(results, "quick-check-ok", assertQuickCheckNative(["ok"], "DB FAILED"), "ok");
push(results, "quick-check-bad", assertQuickCheckNative(["row 5 missing"], "DB FAILED"), "error:DB FAILED");
push(results, "read-table-names", parsed(readTableNamesNative([{ name: "users" }, { name: "orders" }])), [
  "users",
  "orders",
]);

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
  throw new Error(`${report.failed} misc sweep fourteen case(s) differ. See ${join(outDir, "report.json")}`);
}
