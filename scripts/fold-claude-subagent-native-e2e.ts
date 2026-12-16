import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";

type FoldClaudeSubagentNative = NativeRecord<"FoldClaudeSubagentNative">;

import type { NativeRecord } from "../src/backend/native-protocol";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("agent/fold-claude-subagent");

function foldClaudeSubagentAllNative(
  input: NativeRecord<"FoldClaudeSubagentAllInput">,
): FoldClaudeSubagentNative | undefined {
  const result = callNative({ op: "foldClaudeSubagentAll", input });
  if (result === undefined || !isDynamicRecord(result.value)) return undefined;
  const value = result.value;
  if (typeof value.start !== "boolean") return undefined;
  return {
    start: value.start,
    ...(typeof value.title === "string" ? { title: value.title } : {}),
    ...(value.agentType === null || typeof value.agentType === "string" ? { agentType: value.agentType } : {}),
    ...(value.prompt === null || typeof value.prompt === "string" ? { prompt: value.prompt } : {}),
    ...(typeof value.background === "boolean" ? { background: value.background } : {}),
  };
}

function foldClaudeSubagentDecision(input: {
  toolKnown: boolean;
  hasTurn: boolean;
  callInput: unknown;
}): NativeRecord<"FoldClaudeSubagentDecision"> {
  const native = foldClaudeSubagentAllNative(input);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "fold-claude-subagent-native-e2e");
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
    name: "fold-start",
    run: () =>
      foldClaudeSubagentDecision({
        toolKnown: true,
        hasTurn: false,
        callInput: { description: "Research", subagent_type: "explore", prompt: "go", run_in_background: true },
      }),
    native: () =>
      foldClaudeSubagentAllNative({
        toolKnown: true,
        hasTurn: false,
        callInput: { description: "Research", subagent_type: "explore", prompt: "go", run_in_background: true },
      }),
  },
  {
    name: "fold-duplicate",
    run: () => foldClaudeSubagentDecision({ toolKnown: true, hasTurn: true, callInput: {} }),
    native: () => foldClaudeSubagentAllNative({ toolKnown: true, hasTurn: true, callInput: {} }),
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
    `${report.failed} fold-claude-subagent-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
