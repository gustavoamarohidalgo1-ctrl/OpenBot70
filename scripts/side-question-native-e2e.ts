import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentSummary, AskSideQuestionInput, ConversationMessage } from "@openbot/contracts/ipc";
import { chatTranscript, sideQuestionPrompt } from "../src/backend/agent/side-question";
import { callNative, chatTranscriptNative } from "../src/backend/agent/side-question-native";

function earlierTurnsNative(
  earlier: AskSideQuestionInput["earlier"],
  messageCharacters: number,
  earlierCharacters: number,
): AskSideQuestionInput["earlier"] | undefined {
  return callNative.api.earlierTurns(
    messageCharacters,
    earlierCharacters,
    earlier.map((turn) => ({ question: turn.question, answer: turn.answer })),
  );
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "side-question-native-e2e");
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

let counter = 0;
function msg(
  author: ConversationMessage["author"],
  text: string,
  extra: Partial<ConversationMessage> = {},
): ConversationMessage {
  counter += 1;
  return {
    id: `m${counter}`,
    author,
    text,
    createdAt: "2026-12-01T00:00:00.000Z",
    status: "completed",
    ...extra,
  };
}

const agent = { name: "Ada" };

interface ChatCase {
  readonly name: string;
  readonly messages: ConversationMessage[];
  readonly budget?: number;
  readonly nativeExpected: boolean;
}

const chatCases: ChatCase[] = [
  {
    name: "sender-naming",
    messages: [
      msg("user", "hello"),
      msg("assistant", "hi there"),
      msg("assistant", "from other", { senderAgentId: "agent-2" }),
      msg("agent", "own reply"),
    ],
    nativeExpected: true,
  },
  {
    name: "member-names",
    messages: [
      msg("user", "from member", { senderMember: { id: "m1", name: "Bea" } }),
      msg("user", "empty name", { senderMember: { id: "m2", name: "" } }),
      msg("user", "no member"),
    ],
    nativeExpected: true,
  },
  {
    name: "filtering",
    messages: [
      msg("system", "system text"),
      msg("assistant", "commentary text", { itemType: "commentary" }),
      msg("assistant", "question text", { itemType: "question_prompt" }),
      msg("assistant", "welcome text", { itemType: "agent_welcome" }),
      msg("assistant", "plan text", { itemType: "plan" }),
      msg("assistant", "visual text", { itemType: "visual-reply:1" }),
      msg("assistant", "   "),
      msg("assistant", "kept text"),
    ],
    nativeExpected: true,
  },
  {
    name: "slice-long-text",
    messages: [msg("user", "x".repeat(5000))],
    nativeExpected: true,
  },
  {
    name: "budget-break",
    budget: 12,
    messages: [msg("user", "12345"), msg("assistant", "abcde"), msg("agent", "vwxyz")],
    nativeExpected: true,
  },
  {
    name: "budget-exact-fit",
    budget: 15,
    messages: [msg("user", "12345"), msg("assistant", "abcde"), msg("agent", "vwxyz")],
    nativeExpected: true,
  },
  {
    name: "budget-zero",
    budget: 0,
    messages: [msg("user", "hello")],
    nativeExpected: true,
  },
  { name: "empty-messages", messages: [], nativeExpected: true },
  {
    name: "nonascii-fallback",
    messages: [msg("user", "café text")],
    nativeExpected: false,
  },
];

for (const entry of chatCases) {
  process.env.OPENBOT_SIDE_QUESTION_DISABLED = "1";
  const expected =
    entry.budget === undefined
      ? chatTranscript(agent, entry.messages)
      : chatTranscript(agent, entry.messages, entry.budget);
  delete process.env.OPENBOT_SIDE_QUESTION_DISABLED;
  const native =
    entry.budget === undefined
      ? chatTranscriptNative(agent.name, entry.messages, 60_000, 4000)
      : chatTranscriptNative(agent.name, entry.messages, entry.budget, 4000);
  const wired =
    entry.budget === undefined
      ? chatTranscript(agent, entry.messages)
      : chatTranscript(agent, entry.messages, entry.budget);
  record(
    `chat:${entry.name}`,
    same(wired, expected) && (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

function fullAgent(): AgentSummary {
  return {
    id: "agent-1",
    name: "Ada",
    title: "Writer",
    description: "Writes short notes.",
    notifications: false,
    provider: "claude",
    model: "claude-sonnet",
    reasoningEffort: "medium",
    threadId: null,
    workspacePath: "/workspace",
    preview: "",
    updatedAt: null,
    avatarSeed: "agent-1",
    avatarHue: null,
    avatarUrl: null,
  };
}

function expectedEarlier(turns: AskSideQuestionInput["earlier"]): AskSideQuestionInput["earlier"] {
  const kept: Array<{ question: string; answer: string }> = [];
  let characters = 0;
  for (const turn of [...turns].reverse()) {
    const question = turn.question.slice(0, 4000);
    const answer = turn.answer.slice(0, 4000);
    if (characters + question.length + answer.length > 60_000) break;
    characters += question.length + answer.length;
    kept.push({ question, answer });
  }
  return kept.reverse();
}

interface EarlierCase {
  readonly name: string;
  readonly earlier: AskSideQuestionInput["earlier"];
  readonly nativeExpected: boolean;
}

const manyTurns: AskSideQuestionInput["earlier"] = [];
for (let index = 0; index < 10; index += 1) {
  manyTurns.push({ question: "q".repeat(4000), answer: "a".repeat(4000) });
}

const earlierCases: EarlierCase[] = [
  {
    name: "two-turns",
    earlier: [
      { question: "first q", answer: "first a" },
      { question: "second q", answer: "second a" },
    ],
    nativeExpected: true,
  },
  { name: "empty-earlier", earlier: [], nativeExpected: true },
  { name: "budget-walk", earlier: manyTurns, nativeExpected: true },
  {
    name: "slice-long-fields",
    earlier: [{ question: "q".repeat(5000), answer: "a".repeat(5000) }],
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    earlier: [{ question: "café q", answer: "a" }],
    nativeExpected: false,
  },
];

for (const entry of earlierCases) {
  const native = earlierTurnsNative(entry.earlier, 4000, 60_000);
  const input: AskSideQuestionInput = { agentId: "agent-1", question: "current", earlier: entry.earlier };
  process.env.OPENBOT_SIDE_QUESTION_DISABLED = "1";
  const expectedPrompt = sideQuestionPrompt(fullAgent(), [], input);
  delete process.env.OPENBOT_SIDE_QUESTION_DISABLED;
  const wiredPrompt = sideQuestionPrompt(fullAgent(), [], input);
  record(
    `earlier:${entry.name}`,
    wiredPrompt === expectedPrompt &&
      (entry.nativeExpected ? same(native, expectedEarlier(entry.earlier)) : native === undefined),
    native !== undefined,
  );
}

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
  throw new Error(`${report.failed} side question case(s) differ. See ${join(outDir, "report.json")}`);
}
