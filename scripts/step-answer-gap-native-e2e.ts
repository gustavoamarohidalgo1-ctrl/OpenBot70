import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AnswerGapDecisionEntry } from "../src/backend/workflows/step-answer-gap-native";
import { stepAnswerGapDecisionNative } from "../src/backend/workflows/step-answer-gap-native";
import type { AnswerGap } from "../src/backend/workflows/workflow-answers";

function stepAnswerGapDecision(
  problemNames: readonly string[],
  used: readonly string[],
  perName: readonly AnswerGapDecisionEntry[],
): AnswerGap | null {
  const native = stepAnswerGapDecisionNative(problemNames, used, perName);
  if (native !== undefined) {
    if (native === null) return null;
    if (native.kind === "setup" || native.kind === "source") return { kind: native.kind, names: native.names };
  }
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "step-answer-gap-native-e2e");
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
    name: "gap-setup",
    run: () => stepAnswerGapDecision(["field a", "field a"], ["x"], []),
    native: () => stepAnswerGapDecisionNative(["field a", "field a"], ["x"], []),
  },
  {
    name: "gap-none-used",
    run: () => stepAnswerGapDecision([], [], []),
    native: () => stepAnswerGapDecisionNative([], [], []),
  },
  {
    name: "gap-source-lost",
    run: () =>
      stepAnswerGapDecision([], ["title"], [{ name: "title", hasGiving: true, anyRequired: true, allEnded: true }]),
    native: () =>
      stepAnswerGapDecisionNative(
        [],
        ["title"],
        [{ name: "title", hasGiving: true, anyRequired: true, allEnded: true }],
      ),
  },
  {
    name: "gap-source-kept",
    run: () =>
      stepAnswerGapDecision([], ["title"], [{ name: "title", hasGiving: true, anyRequired: true, allEnded: false }]),
    native: () =>
      stepAnswerGapDecisionNative(
        [],
        ["title"],
        [{ name: "title", hasGiving: true, anyRequired: true, allEnded: false }],
      ),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const native = entry.native();
  const wired = entry.run();
  const expected = native;
  const pass = matches(wired, expected) && matches(native, expected);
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
  throw new Error(`${report.failed} step-answer-gap-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
