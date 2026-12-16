import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toolProgressFields, toolProgressKindDecision } from "../src/backend/agent/thread-items";
import { toolProgressKindNative } from "../src/backend/agent/tool-progress-kind-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "tool-progress-kind-native-e2e");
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
  process.env.OPENBOT_TOOL_PROGRESS_KIND_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_TOOL_PROGRESS_KIND_DISABLED;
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
    name: "kind-not-tool",
    run: () => toolProgressKindDecision({ type: "message", text: "hi" }, false),
    native: () => toolProgressKindNative(toolProgressFields({ type: "message", text: "hi" }, false)),
  },
  {
    name: "kind-failed",
    run: () => toolProgressKindDecision({ type: "toolCall", name: "run", status: "failed" }, true),
    native: () => toolProgressKindNative(toolProgressFields({ type: "toolCall", name: "run", status: "failed" }, true)),
  },
  {
    name: "kind-capture-screen",
    run: () => toolProgressKindDecision({ type: "toolCall", name: "capture_screen" }, false),
    native: () => toolProgressKindNative(toolProgressFields({ type: "toolCall", name: "capture_screen" }, false)),
  },
  {
    name: "kind-web-search-descriptor",
    run: () => toolProgressKindDecision({ type: "toolCall", name: "web_search" }, false),
    native: () => toolProgressKindNative(toolProgressFields({ type: "toolCall", name: "web_search" }, false)),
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
  throw new Error(`${report.failed} tool-progress-kind-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
