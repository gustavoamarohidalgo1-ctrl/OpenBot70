import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toolActivityDecision } from "../src/backend/agent/thread-items";
import { toolActivityKindNative } from "../src/backend/agent/tool-activity-kind-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "tool-activity-kind-native-e2e");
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
  process.env.OPENBOT_TOOL_ACTIVITY_KIND_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_TOOL_ACTIVITY_KIND_DISABLED;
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
    name: "activity-not-tool",
    run: () =>
      toolActivityDecision({
        isToolItem: false,
        completed: false,
        hasBrowser: false,
        openBot: null,
        readingTools: [],
        usageKind: null,
      }),
    native: () =>
      toolActivityKindNative({
        isToolItem: false,
        completed: false,
        hasBrowser: false,
        openBot: null,
        readingTools: [],
        usageKind: null,
      }),
  },
  {
    name: "activity-completed",
    run: () =>
      toolActivityDecision({
        isToolItem: true,
        completed: true,
        hasBrowser: true,
        openBot: null,
        readingTools: [],
        usageKind: "command",
      }),
    native: () =>
      toolActivityKindNative({
        isToolItem: true,
        completed: true,
        hasBrowser: true,
        openBot: null,
        readingTools: [],
        usageKind: "command",
      }),
  },
  {
    name: "activity-reading-tool",
    run: () =>
      toolActivityDecision({
        isToolItem: true,
        completed: false,
        hasBrowser: false,
        openBot: "history_read",
        readingTools: ["history_read"],
        usageKind: "command",
      }),
    native: () =>
      toolActivityKindNative({
        isToolItem: true,
        completed: false,
        hasBrowser: false,
        openBot: "history_read",
        readingTools: ["history_read"],
        usageKind: "command",
      }),
  },
  {
    name: "activity-usage-fallback",
    run: () =>
      toolActivityDecision({
        isToolItem: true,
        completed: false,
        hasBrowser: false,
        openBot: null,
        readingTools: [],
        usageKind: "file_read",
      }),
    native: () =>
      toolActivityKindNative({
        isToolItem: true,
        completed: false,
        hasBrowser: false,
        openBot: null,
        readingTools: [],
        usageKind: "file_read",
      }),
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
  throw new Error(`${report.failed} tool-activity-kind-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
