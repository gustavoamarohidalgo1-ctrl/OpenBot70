import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { planApprovalQuestion } from "../src/backend/agent/plan-approval";
import { planApprovalQuestionNative } from "../src/backend/agent/plan-approval-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "plan-approval-native-e2e");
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

function expectedDecision(planText: unknown): { kind: string; text: string } {
  const plan = typeof planText === "string" ? planText.trim() : "";
  const limit = INPUT_LIMITS.promptQuestion;
  if (!plan) return { kind: "empty", text: "" };
  if (plan.length > limit) return { kind: "truncated", text: `${plan.slice(0, limit - 1)}…` };
  return { kind: "plain", text: plan };
}

interface PlanCase {
  readonly name: string;
  readonly input: unknown;
  readonly nativeExpected: boolean;
}

const cases: PlanCase[] = [
  { name: "short-plan", input: "Build a small tool.", nativeExpected: true },
  { name: "trimmed-plan", input: "  Build a small tool.  \n", nativeExpected: true },
  { name: "empty-string", input: "", nativeExpected: true },
  { name: "whitespace-only", input: " \n\t ", nativeExpected: true },
  { name: "null-input", input: null, nativeExpected: true },
  { name: "undefined-input", input: undefined, nativeExpected: true },
  { name: "number-input", input: 42, nativeExpected: true },
  { name: "boolean-input", input: true, nativeExpected: true },
  { name: "object-input", input: { plan: "x" }, nativeExpected: true },
  { name: "array-input", input: ["x"], nativeExpected: true },
  { name: "exactly-at-limit", input: "x".repeat(INPUT_LIMITS.promptQuestion), nativeExpected: true },
  { name: "one-over-limit", input: "x".repeat(INPUT_LIMITS.promptQuestion + 1), nativeExpected: true },
  { name: "long-plan", input: "a".repeat(5000), nativeExpected: true },
  { name: "padded-over-limit", input: `  ${"y".repeat(INPUT_LIMITS.promptQuestion + 10)}  `, nativeExpected: true },
  { name: "nonascii-fallback", input: "café plan", nativeExpected: false },
];

for (const entry of cases) {
  process.env.OPENBOT_PLAN_APPROVAL_DISABLED = "1";
  const expected = planApprovalQuestion(entry.input);
  delete process.env.OPENBOT_PLAN_APPROVAL_DISABLED;
  const native = planApprovalQuestionNative(entry.input);
  const decisionOk = entry.nativeExpected
    ? native !== undefined && same(native, expectedDecision(entry.input))
    : native === undefined;
  record(entry.name, same(planApprovalQuestion(entry.input), expected) && decisionOk, native !== undefined);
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
  throw new Error(`${report.failed} plan approval case(s) differ. See ${join(outDir, "report.json")}`);
}
