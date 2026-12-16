import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentPromptQuestion } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { dynamicPromptResultAllNative } from "../src/backend/agent/dynamic-prompt-result-native";
import type { DynamicToolResult } from "../src/backend/protocol";

function promptToolResult(native: DynamicRecord | undefined, allowImage: boolean): DynamicToolResult | undefined {
  if (native?.success !== true || !Array.isArray(native.contentItems)) return undefined;
  const contentItems: DynamicToolResult["contentItems"] = [];
  for (const item of native.contentItems) {
    if (!isDynamicRecord(item)) return undefined;
    if (item.type === "inputText" && typeof item.text === "string")
      contentItems.push({ type: "inputText", text: item.text });
    else if (allowImage && item.type === "inputImage" && typeof item.imageUrl === "string")
      contentItems.push({ type: "inputImage", imageUrl: item.imageUrl });
    else return undefined;
  }
  return { success: true, contentItems };
}

function dynamicPromptResultDecision(
  questions: AgentPromptQuestion[],
  answers: Record<string, string[]>,
): DynamicToolResult {
  const native = promptToolResult(dynamicPromptResultAllNative(questions, answers), true);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "dynamic-prompt-result-native-e2e");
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
    name: "dynamic-answered",
    run: () =>
      dynamicPromptResultDecision([{ id: "q1", header: "", question: "Color?", isSecret: false, options: null }], {
        q1: ["red"],
      }),
    native: () =>
      dynamicPromptResultAllNative([{ id: "q1", header: "", question: "Color?", isSecret: false, options: null }], {
        q1: ["red"],
      }),
  },
  {
    name: "dynamic-skipped",
    run: () =>
      dynamicPromptResultDecision([{ id: "q1", header: "", question: "Color?", isSecret: false, options: null }], {}),
    native: () =>
      dynamicPromptResultAllNative([{ id: "q1", header: "", question: "Color?", isSecret: false, options: null }], {}),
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
    `${report.failed} dynamic-prompt-result-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
