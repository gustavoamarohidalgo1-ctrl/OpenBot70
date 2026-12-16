import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { splitLeadingThought } from "../src/backend/leading-thought";
import { splitLeadingThoughtNative } from "../src/backend/leading-thought-split-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "leading-thought-split-native-e2e");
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
  process.env.OPENBOT_LEADING_THOUGHT_SPLIT_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_LEADING_THOUGHT_SPLIT_DISABLED;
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
    name: "think-block",
    run: () => splitLeadingThought("<think>why</think>Answer"),
    native: () => splitLeadingThoughtNative("<think>why</think>Answer"),
  },
  {
    name: "thinking-block",
    run: () => splitLeadingThought("<thinking>why</thinking>\nAnswer"),
    native: () => splitLeadingThoughtNative("<thinking>why</thinking>\nAnswer"),
  },
  {
    name: "leading-spaces",
    run: () => splitLeadingThought("  <think>why</think>Answer"),
    native: () => splitLeadingThoughtNative("  <think>why</think>Answer"),
  },
  {
    name: "plain-answer",
    run: () => splitLeadingThought("Plain answer"),
    native: () => splitLeadingThoughtNative("Plain answer"),
  },
  {
    name: "unclosed-thought",
    run: () => splitLeadingThought("<think>unfinished"),
    native: () => splitLeadingThoughtNative("<think>unfinished"),
  },
  {
    name: "partial-tag",
    run: () => splitLeadingThought("<thi partial"),
    native: () => splitLeadingThoughtNative("<thi partial"),
  },
  {
    name: "empty-text",
    run: () => splitLeadingThought(""),
    native: () => splitLeadingThoughtNative(""),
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
    `${report.failed} leading-thought-split-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
