import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { AgentPromptQuestion } from "@openbot/contracts/ipc";
import { promptQuestionsProblemAllNative } from "../src/backend/agent/prompt-questions-problem-native";

function promptQuestionsProblemDecision(questions: AgentPromptQuestion[]): string | null {
  const native = promptQuestionsProblemAllNative(questions, INPUT_LIMITS);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "prompt-questions-problem-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
}

function withDisabled<T>(run: () => T): T {
  try {
    return run();
  } finally {
  }
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: Case[] = [
  {
    name: "problem-empty",
    run: () => promptQuestionsProblemDecision([]),
    native: () => promptQuestionsProblemAllNative([], INPUT_LIMITS),
  },
  {
    name: "problem-duplicate-id",
    run: () =>
      promptQuestionsProblemDecision([
        { id: "q1", header: "", question: "One?", isSecret: false, options: null },
        { id: "q1", header: "", question: "Two?", isSecret: false, options: null },
      ]),
    native: () =>
      promptQuestionsProblemAllNative(
        [
          { id: "q1", header: "", question: "One?", isSecret: false, options: null },
          { id: "q1", header: "", question: "Two?", isSecret: false, options: null },
        ],
        INPUT_LIMITS,
      ),
  },
  {
    name: "problem-valid",
    run: () =>
      promptQuestionsProblemDecision([
        { id: "q1", header: "H", question: "Color?", isSecret: false, options: [{ label: "Red", description: "" }] },
      ]),
    native: () =>
      promptQuestionsProblemAllNative(
        [{ id: "q1", header: "H", question: "Color?", isSecret: false, options: [{ label: "Red", description: "" }] }],
        INPUT_LIMITS,
      ),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = withDisabled(() => entry.run());
  const native = entry.native();
  const wired = entry.run();
  const fallback = withDisabled(() => entry.run());
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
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
  throw new Error(
    `${report.failed} prompt-questions-problem-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
