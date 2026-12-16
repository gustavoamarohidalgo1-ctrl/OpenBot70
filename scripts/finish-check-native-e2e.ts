import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationMessage } from "@openbot/contracts/ipc";
import {
  completedFormLine,
  type FinishCheckInput,
  type FinishCheckResult,
  finishCheckGap,
  finishCheckPrompt,
  namesRoutineOnlyTool,
} from "../src/backend/agent/finish-check";
import {
  completedFormLineNative,
  finishCheckGapNative,
  finishCheckPromptNative,
  namesRoutineOnlyToolNative,
} from "../src/backend/agent/finish-check-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "finish-check-native-e2e");
mkdirSync(outDir, { recursive: true });

const TS = "2026-01-01T00:00:00.000Z";

type StepInput = FinishCheckInput["steps"][number];

function step(index: number, overrides: Partial<StepInput> = {}): StepInput {
  return { id: `s${index}`, kind: "tool", text: `step ${index}`, startedAt: TS, endedAt: null, ...overrides };
}

function input(overrides: Partial<FinishCheckInput> = {}): FinishCheckInput {
  return {
    request: ["Fix the tests"],
    context: [],
    steps: [],
    plan: null,
    answer: "Done.",
    continuations: 0,
    ...overrides,
  };
}

function message(overrides: Partial<ConversationMessage> = {}): ConversationMessage {
  return { id: "m1", author: "assistant", text: "", createdAt: TS, status: "completed", ...overrides };
}

const results: Array<{ name: string; pass: boolean; nativeUsed: boolean }> = [];

interface PromptCase {
  readonly name: string;
  readonly input: FinishCheckInput;
  readonly nativeExpected: boolean;
}

const promptCases: PromptCase[] = [
  { name: "minimal", input: input(), nativeExpected: true },
  {
    name: "full",
    input: input({
      request: ["Fix the failing tests and keep the output short.", "x".repeat(2500)],
      requestFromUser: true,
      replies: ["Teammate report one", "Teammate report two", "Teammate report three", "Teammate report four"],
      later: [{ author: "user", text: "Also update the docs" }],
      context: [
        { author: "routine run", text: "nightly task" },
        { author: "user", text: "context one" },
        { author: "user", text: "context two" },
        { author: "assistant", text: "context three" },
        { author: "user", text: "context four" },
        { author: "assistant", text: "context five" },
        { author: "user", text: "context six" },
        { author: "routine run", text: "recent nightly task" },
      ],
      steps: [
        step(0, { tool: "run_tests", result: "r".repeat(300) }),
        step(1, { tool: "routine_no_update", failed: true, error: "boom failed" }),
        step(2, { kind: "reasoning", text: "thinking" }),
        step(3, { command: "npm test", result: "passed" }),
      ],
      plan: {
        explanation: null,
        steps: [
          { id: "p1", text: "Reproduce the failure", status: "completed" },
          { id: "p2", text: "Fix and verify", status: "inProgress" },
        ],
      },
      answer: "Fixed. All tests pass now.",
      earlierAnswers: ["first answer", "second answer", "third answer", "fourth answer"],
      earlierGaps: ["missing docs update"],
      completedForms: Array.from({ length: 12 }, (_, i) => `saved: form ${i} (field${i})`),
      continuations: 2,
      awaitsTeammate: true,
    }),
    nativeExpected: true,
  },
  {
    name: "empty-answer",
    input: input({ answer: "", steps: [step(0, { tool: "run_tests", result: "all green" })] }),
    nativeExpected: true,
  },
  {
    name: "long-answer",
    input: input({ answer: "a".repeat(5000), earlierAnswers: ["b".repeat(2500)] }),
    nativeExpected: true,
  },
  { name: "fallback-nonascii", input: input({ request: ["café fix"] }), nativeExpected: false },
];

for (const entry of promptCases) {
  process.env.OPENBOT_FINISH_CHECK_DISABLED = "1";
  const expected = finishCheckPrompt(entry.input);
  delete process.env.OPENBOT_FINISH_CHECK_DISABLED;
  const native = finishCheckPromptNative(entry.input);
  const wired = finishCheckPrompt(entry.input);
  const pass = wired === expected && (entry.nativeExpected ? native === expected : native === undefined);
  results.push({ name: `prompt:${entry.name}`, pass, nativeUsed: native !== undefined });
}

function answeredPrompt(isSecret: boolean): ConversationMessage["questionPrompt"] {
  return {
    requestId: "r1",
    questions: [{ id: "q1", header: "Name", question: "Your name?", isSecret, options: null }],
    resolution: { status: "answered", responses: { q1: { status: "answered" } } },
  };
}

type FormBlockExtra = Partial<Pick<NonNullable<ConversationMessage["uiBlock"]>, "apiKey" | "vault" | "location">>;

const formBlock = (extra: FormBlockExtra) => ({
  version: 1 as const,
  blockId: "b1",
  spec: { type: "form" as const, title: "Login form", fields: [{ id: "q1", kind: "text" as const, label: "Name" }] },
  state: { status: "answered" as const },
  ...extra,
});

interface FormCase {
  readonly name: string;
  readonly message: ConversationMessage;
}

const formCases: FormCase[] = [
  { name: "question-plain", message: message({ questionPrompt: answeredPrompt(false) }) },
  { name: "secure-form", message: message({ questionPrompt: answeredPrompt(true), uiBlock: formBlock({}) }) },
  {
    name: "api-key-form",
    message: message({
      questionPrompt: answeredPrompt(true),
      uiBlock: formBlock({ apiKey: true }),
    }),
  },
  {
    name: "api-key-unanswered-secret",
    message: message({
      questionPrompt: answeredPrompt(false),
      uiBlock: formBlock({ apiKey: true }),
    }),
  },
  {
    name: "vault-form",
    message: message({
      questionPrompt: answeredPrompt(false),
      uiBlock: formBlock({ vault: { kind: "login" } }),
    }),
  },
  {
    name: "location-form",
    message: message({
      questionPrompt: answeredPrompt(false),
      uiBlock: formBlock({ location: true }),
    }),
  },
  {
    name: "auto-answer-done",
    message: message({
      questionPrompt: answeredPrompt(false),
      uiBlock: {
        ...formBlock({}),
        state: { status: "answered" as const, autoAnswer: { actionId: "a1", at: TS, done: true } },
      },
    }),
  },
  {
    name: "not-answered",
    message: message({
      questionPrompt: {
        requestId: "r1",
        questions: answeredPrompt(false)?.questions ?? [],
        resolution: { status: "expired" },
      },
    }),
  },
];

for (const entry of formCases) {
  process.env.OPENBOT_FINISH_CHECK_DISABLED = "1";
  const expected = completedFormLine(entry.message);
  delete process.env.OPENBOT_FINISH_CHECK_DISABLED;
  const native = completedFormLineNative(entry.message);
  const wired = completedFormLine(entry.message);
  results.push({
    name: `form:${entry.name}`,
    pass: wired === expected && native === expected,
    nativeUsed: native !== undefined,
  });
}

interface GapCase {
  readonly name: string;
  readonly result: FinishCheckResult;
}

const gapCases: GapCase[] = [
  { name: "continue-trimmed", result: { verdict: "continue", missing: "  do the missing thing  " } },
  { name: "done-null", result: { verdict: "done", missing: "ignored" } },
  { name: "continue-blank", result: { verdict: "continue", missing: "   " } },
  { name: "continue-long", result: { verdict: "continue", missing: "x".repeat(700) } },
  { name: "waiting-null", result: { verdict: "waiting", missing: "later" } },
];

for (const entry of gapCases) {
  process.env.OPENBOT_FINISH_CHECK_DISABLED = "1";
  const expected = finishCheckGap(entry.result);
  delete process.env.OPENBOT_FINISH_CHECK_DISABLED;
  const native = finishCheckGapNative(entry.result);
  const wired = finishCheckGap(entry.result);
  results.push({
    name: `gap:${entry.name}`,
    pass: wired === expected && native === expected,
    nativeUsed: native !== undefined,
  });
}

const nameCases: Array<{ name: string; gap: string }> = [
  { name: "plain", gap: "call routine_no_update now" },
  { name: "left-alnum", gap: "xroutine_no_update" },
  { name: "right-alnum", gap: "routine_no_update2" },
  { name: "right-underscore", gap: "routine_no_update_more" },
  { name: "left-underscore", gap: "_routine_no_update" },
  { name: "punctuation", gap: "call routine_no_update." },
  { name: "report-failure", gap: "use routine_report_failure!" },
  { name: "none", gap: "no tools here" },
];

for (const entry of nameCases) {
  process.env.OPENBOT_FINISH_CHECK_DISABLED = "1";
  const expected = namesRoutineOnlyTool(entry.gap);
  delete process.env.OPENBOT_FINISH_CHECK_DISABLED;
  const native = namesRoutineOnlyToolNative(entry.gap);
  const wired = namesRoutineOnlyTool(entry.gap);
  results.push({
    name: `names:${entry.name}`,
    pass: wired === expected && native === expected,
    nativeUsed: native !== undefined,
  });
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
  throw new Error(`${report.failed} finish check case(s) differ. See ${join(outDir, "report.json")}`);
}
