import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentRuntimePrompt } from "@openbot/contracts/ipc";
import { type AttentionQueueSources, buildAttentionQueue } from "../src/backend/agent/attention-queue";
import { clipTextNative } from "../src/backend/agent/attention-queue-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "attention-clip-native-e2e");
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

const directCases: Array<{
  name: string;
  text: string;
  limit: number;
  expected: string | undefined;
}> = [
  { name: "short", text: "hello", limit: 200, expected: "hello" },
  { name: "padded", text: "  hello  ", limit: 200, expected: "hello" },
  { name: "exact-limit", text: "x".repeat(200), limit: 200, expected: "x".repeat(200) },
  { name: "over-by-one", text: "x".repeat(201), limit: 200, expected: `${"x".repeat(199)}…` },
  { name: "limit-one", text: "hello", limit: 1, expected: "…" },
  { name: "limit-zero", text: "hello", limit: 0, expected: "…" },
  { name: "limit-two", text: "hello", limit: 2, expected: "h…" },
  { name: "empty", text: "", limit: 200, expected: "" },
  { name: "whitespace-only", text: "   ", limit: 200, expected: "" },
  { name: "internal-spaces", text: "a b c", limit: 200, expected: "a b c" },
  { name: "trim-controls", text: "\t\n hello \r\n", limit: 200, expected: "hello" },
  { name: "words-over-limit", text: "aa bb cc dd ee", limit: 10, expected: "aa bb cc …" },
  { name: "nonascii-fallback", text: "café", limit: 200, expected: undefined },
  { name: "astral-fallback", text: "😀😀", limit: 200, expected: undefined },
  { name: "negative-limit", text: "hello", limit: -1, expected: undefined },
  { name: "fractional-limit", text: "hello", limit: 2.5, expected: undefined },
];

for (const entry of directCases) {
  const native = clipTextNative(entry.text, entry.limit);
  record(`direct:${entry.name}`, native === entry.expected, native !== undefined);
}

function promptOf(header: string, question: string, detail?: string): AgentRuntimePrompt {
  return {
    requestId: "r1",
    agentId: "a1",
    threadId: "t1",
    turnId: "turn-1",
    questions: [{ id: "q1", header, question, detail, isSecret: false, options: null }],
  };
}

function sourcesOf(prompts: AgentRuntimePrompt[]): AttentionQueueSources {
  return {
    agents: [{ id: "a1", threadId: "t1" }],
    tasks: () => [],
    pending: { prompts, approvals: [], takeovers: [] },
    unread: () => false,
    latestReply: () => null,
    turnAttachments: () => [],
  };
}

const wiredCases: Array<{
  name: string;
  prompts: AgentRuntimePrompt[];
  expectedTitle: string;
  expectedSummary: string;
}> = [
  {
    name: "header-and-question-clipped",
    prompts: [promptOf("H".repeat(250), "Q".repeat(600))],
    expectedTitle: `${"H".repeat(199)}…`,
    expectedSummary: `${"Q".repeat(499)}…`,
  },
  {
    name: "blank-header-uses-question",
    prompts: [promptOf("   ", "Q".repeat(250), "D".repeat(600))],
    expectedTitle: `${"Q".repeat(199)}…`,
    expectedSummary: `${"D".repeat(499)}…`,
  },
  {
    name: "short-fields",
    prompts: [promptOf("Short header", "Short question", "Short detail")],
    expectedTitle: "Short header",
    expectedSummary: "Short question",
  },
];

for (const entry of wiredCases) {
  process.env.OPENBOT_ATTENTION_CLIP_DISABLED = "1";
  const expected = buildAttentionQueue(sourcesOf(entry.prompts));
  delete process.env.OPENBOT_ATTENTION_CLIP_DISABLED;
  const actual = buildAttentionQueue(sourcesOf(entry.prompts));
  const item = actual[0];
  record(
    `wired:${entry.name}`,
    JSON.stringify(actual) === JSON.stringify(expected) &&
      item?.title === entry.expectedTitle &&
      item?.summary === entry.expectedSummary,
    true,
  );
}

process.env.OPENBOT_ATTENTION_CLIP_DISABLED = "1";
const disabledExpected = buildAttentionQueue(sourcesOf([promptOf("H".repeat(250), "Q")]));
const disabledFacade = buildAttentionQueue(sourcesOf([promptOf("H".repeat(250), "Q")]));
const disabledNative = clipTextNative("hello", 200);
delete process.env.OPENBOT_ATTENTION_CLIP_DISABLED;
record(
  "disabled:facade-fallback",
  JSON.stringify(disabledFacade) === JSON.stringify(disabledExpected) && disabledNative === undefined,
  false,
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
  throw new Error(`${report.failed} attention clip case(s) differ. See ${join(outDir, "report.json")}`);
}
