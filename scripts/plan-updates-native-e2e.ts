import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { acpPlanSteps, acpToolPlanSteps, planFromNotification } from "../src/backend/agent/plan-updates";
import {
  acpPlanStepsNative,
  acpToolPlanStepsNative,
  planFromNotificationNative,
} from "../src/backend/agent/plan-updates-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "plan-updates-native-e2e");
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

interface DecodeCase {
  readonly name: string;
  readonly input: unknown;
  readonly nativeExpected: boolean;
}

const planCases: DecodeCase[] = [
  {
    name: "valid-plan",
    input: {
      explanation: "Why this plan",
      plan: [
        { step: "One", status: "completed", activeText: "Doing one" },
        { step: "Two", status: "in_progress" },
        { step: "Three", status: "inProgress" },
        { step: "Four", status: "weird" },
        { step: "Five" },
      ],
    },
    nativeExpected: true,
  },
  { name: "missing-plan", input: { explanation: "x" }, nativeExpected: true },
  { name: "plan-not-array", input: { plan: "no" }, nativeExpected: true },
  { name: "params-null", input: null, nativeExpected: true },
  { name: "params-string", input: "str", nativeExpected: true },
  { name: "params-array", input: [1], nativeExpected: true },
  { name: "params-number", input: 42, nativeExpected: true },
  {
    name: "junk-entries",
    input: { plan: [42, { status: "completed" }, { step: 7 }, { step: "Ok", status: "completed", activeText: "" }] },
    nativeExpected: true,
  },
  {
    name: "explanation-nonstring",
    input: { plan: [{ step: "A" }], explanation: 5 },
    nativeExpected: true,
  },
  { name: "empty-plan", input: { explanation: "x", plan: [] }, nativeExpected: true },
  {
    name: "nonascii-step",
    input: { plan: [{ step: "café step", status: "pending" }] },
    nativeExpected: true,
  },
];

for (const entry of planCases) {
  process.env.OPENBOT_PLAN_UPDATES_DISABLED = "1";
  const expected = planFromNotification(entry.input);
  delete process.env.OPENBOT_PLAN_UPDATES_DISABLED;
  const native = planFromNotificationNative(entry.input);
  record(
    `plan:${entry.name}`,
    same(planFromNotification(entry.input), expected) &&
      (entry.nativeExpected ? native !== undefined : native === undefined),
    native !== undefined,
  );
}

const acpCases: DecodeCase[] = [
  {
    name: "valid-entries",
    input: [
      { content: "First", status: "completed" },
      { content: "Second", status: "in_progress" },
      { content: "Third", status: "inProgress" },
      { content: "Fourth", status: "paused" },
      { content: "Fifth" },
    ],
    nativeExpected: true,
  },
  { name: "null-entries", input: null, nativeExpected: true },
  { name: "object-entries", input: { content: "x" }, nativeExpected: true },
  { name: "string-entries", input: "x", nativeExpected: true },
  {
    name: "junk-entries",
    input: [42, "text", null, { status: "completed" }, { content: 9 }, { content: "Kept", status: "pending" }],
    nativeExpected: true,
  },
  { name: "empty-entries", input: [], nativeExpected: true },
  {
    name: "nonascii-content",
    input: [{ content: "café step", status: "pending" }],
    nativeExpected: true,
  },
];

for (const entry of acpCases) {
  process.env.OPENBOT_PLAN_UPDATES_DISABLED = "1";
  const expected = acpPlanSteps(entry.input);
  delete process.env.OPENBOT_PLAN_UPDATES_DISABLED;
  const native = acpPlanStepsNative(entry.input);
  record(
    `acp:${entry.name}`,
    same(acpPlanSteps(entry.input), expected) && (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

const toolCases: DecodeCase[] = [
  {
    name: "valid-todos",
    input: {
      metadata: {
        todos: [
          { content: "First", status: "completed" },
          { content: "Second", status: "cancelled" },
          { content: "Third", status: "in_progress" },
        ],
      },
    },
    nativeExpected: true,
  },
  { name: "missing-metadata", input: {}, nativeExpected: true },
  { name: "metadata-not-record", input: { metadata: "x" }, nativeExpected: true },
  { name: "todos-not-array", input: { metadata: { todos: "x" } }, nativeExpected: true },
  { name: "raw-not-record", input: null, nativeExpected: true },
  {
    name: "all-cancelled",
    input: { metadata: { todos: [{ content: "Gone", status: "cancelled" }] } },
    nativeExpected: true,
  },
  {
    name: "junk-todos",
    input: { metadata: { todos: [42, { status: "cancelled" }, { content: "Kept" }] } },
    nativeExpected: true,
  },
  {
    name: "nonascii-content",
    input: { metadata: { todos: [{ content: "café step", status: "pending" }] } },
    nativeExpected: true,
  },
];

for (const entry of toolCases) {
  process.env.OPENBOT_PLAN_UPDATES_DISABLED = "1";
  const expected = acpToolPlanSteps(entry.input);
  delete process.env.OPENBOT_PLAN_UPDATES_DISABLED;
  const native = acpToolPlanStepsNative(entry.input);
  record(
    `tool:${entry.name}`,
    same(acpToolPlanSteps(entry.input), expected) &&
      (entry.nativeExpected ? same(native, expected) || (native === null && expected === null) : native === undefined),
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
  throw new Error(`${report.failed} plan updates case(s) differ. See ${join(outDir, "report.json")}`);
}
