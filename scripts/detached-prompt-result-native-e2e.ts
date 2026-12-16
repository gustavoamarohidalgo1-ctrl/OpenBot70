import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { detachedPromptResultAllNative } from "../src/backend/agent/detached-prompt-result-native";
import { detachedPromptResult } from "../src/backend/agent/prompts";

const outDir = join(import.meta.dir, "..", ".openbot-build", "detached-prompt-result-native-e2e");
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
  process.env.OPENBOT_DETACHED_PROMPT_RESULT_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_DETACHED_PROMPT_RESULT_DISABLED;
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
    name: "detached-user-input",
    run: () => detachedPromptResult("user-input"),
    native: () =>
      detachedPromptResultAllNative(
        "user-input",
        "The user has not answered yet. The question stays open in the chat, and the answer arrives as the user's next message, which quotes the question. Do not ask it again. End your turn unless other work does not need the answer.",
      ),
  },
  {
    name: "detached-dynamic-tool",
    run: () => detachedPromptResult("dynamic-tool"),
    native: () =>
      detachedPromptResultAllNative(
        "dynamic-tool",
        "The user has not answered yet. The question stays open in the chat, and the answer arrives as the user's next message, which quotes the question. Do not ask it again. End your turn unless other work does not need the answer.",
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
    `${report.failed} detached-prompt-result-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
