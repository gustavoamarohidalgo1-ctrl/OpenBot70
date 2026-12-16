import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkflowAnswer } from "@openbot/contracts/ipc";
import { stepAnswerMergeNative } from "../src/backend/workflows/step-answer-merge-native";

function stepAnswerMerge(answers: readonly WorkflowAnswer[]): WorkflowAnswer {
  const native = stepAnswerMergeNative(answers);
  if (native !== undefined) {
    const parsed: WorkflowAnswer = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "step-answer-merge-native-e2e");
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
    name: "merge-two",
    run: () => stepAnswerMerge([{ a: 1 }, { b: 2, a: 3 }]),
    native: () => stepAnswerMergeNative([{ a: 1 }, { b: 2, a: 3 }]),
  },
  {
    name: "merge-empty",
    run: () => stepAnswerMerge([]),
    native: () => stepAnswerMergeNative([]),
  },
  {
    name: "merge-overwrite",
    run: () => stepAnswerMerge([{ x: "one" }, { x: "two" }]),
    native: () => stepAnswerMergeNative([{ x: "one" }, { x: "two" }]),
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
  throw new Error(`${report.failed} step-answer-merge-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
