import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toolCallName } from "../src/backend/agent/thread-items";
import { toolCallNameAllNative, toolFailureModeNative } from "../src/backend/agent/tool-failure-mode-native";

function toolFailureMode(status: string | null, isShell: boolean): string {
  return toolFailureModeNative(status, isShell) ?? (status !== "failed" ? "none" : isShell ? "shell" : "reported");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "tool-failure-mode-native-e2e");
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
  process.env.OPENBOT_TOOL_FAILURE_MODE_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_TOOL_FAILURE_MODE_DISABLED;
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
    name: "failed-shell",
    run: () => toolFailureMode("failed", true),
    native: () => toolFailureModeNative("failed", true),
  },
  {
    name: "failed-reported",
    run: () => toolFailureMode("failed", false),
    native: () => toolFailureModeNative("failed", false),
  },
  {
    name: "not-failed",
    run: () => toolFailureMode("completed", true),
    native: () => toolFailureModeNative("completed", true),
  },
  {
    name: "no-status",
    run: () => toolFailureMode(null, false),
    native: () => toolFailureModeNative(null, false),
  },
  {
    name: "call-name-plain",
    run: () => toolCallName({ type: "toolCall", name: "search" }),
    native: () =>
      toolCallNameAllNative({ bridged: null, usageServer: null, usageTool: null, tool: null, name: "search" }),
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
  throw new Error(`${report.failed} tool-failure-mode-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
