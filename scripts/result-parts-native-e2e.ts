import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONVERSATION_TRACE_TEXT_LIMIT } from "@openbot/contracts/ipc";
import { nativeAdapter } from "../src/backend/native-request";

const operations = nativeAdapter("agent/result-parts").exports;
const resultPartsOps = operations;
const resultNative = operations;

import { reportedError, resultParts } from "../src/backend/agent/thread-items";

function boundedTruncateDecision(text: string, tail: boolean, limit: number): string | null | undefined {
  const native = resultNative.boundedTruncateNative(text, tail, limit);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "result-parts-native-e2e");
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
  process.env.OPENBOT_RESULT_PARTS_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_RESULT_PARTS_DISABLED;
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
    name: "parts-string",
    run: () => resultParts(" hello "),
    native: () => resultPartsOps.resultPartsAllNative(" hello ", ["error", "output", "text"]),
  },
  {
    name: "parts-array",
    run: () => resultParts([" a ", { output: "b" }]),
    native: () => resultPartsOps.resultPartsAllNative([" a ", { output: "b" }], ["error", "output", "text"]),
  },
  {
    name: "parts-first-key",
    run: () => resultParts({ text: "t", output: "o" }),
    native: () => resultPartsOps.resultPartsAllNative({ text: "t", output: "o" }, ["output", "text"]),
  },
  {
    name: "parts-empty",
    run: () => resultParts("   "),
    native: () => resultPartsOps.resultPartsAllNative("   ", ["error"]),
  },
  {
    name: "reported-long-error",
    run: () => reportedError(`{"error":" boom "}${"x".repeat(600)}`),
    native: () =>
      resultPartsOps.reportedErrorAllNative(`{"error":" boom "}${"x".repeat(600)}`, CONVERSATION_TRACE_TEXT_LIMIT),
  },
  {
    name: "reported-short-plain",
    run: () => reportedError("plain failure"),
    native: () => resultPartsOps.reportedErrorAllNative("plain failure", CONVERSATION_TRACE_TEXT_LIMIT),
  },
  {
    name: "bounded-head-truncate",
    run: () => boundedTruncateDecision("x".repeat(20), false, 10),
    native: () => resultPartsOps.boundedTruncateNative("x".repeat(20), false, 10),
  },
  {
    name: "bounded-tail-truncate",
    run: () => boundedTruncateDecision("x".repeat(20), true, 10),
    native: () => resultPartsOps.boundedTruncateNative("x".repeat(20), true, 10),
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
  throw new Error(`${report.failed} result-parts-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
