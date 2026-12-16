import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileChangePaths } from "../src/backend/agent/thread-file-history";
import { fileChangePathsNative } from "../src/backend/agent/thread-file-history-paths-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "thread-file-history-paths-native-e2e");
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
  process.env.OPENBOT_THREAD_FILE_HISTORY_PATHS_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_THREAD_FILE_HISTORY_PATHS_DISABLED;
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
    name: "completed-changes",
    run: () =>
      fileChangePaths({
        type: "fileChange",
        status: "completed",
        changes: [{ path: "/a.ts" }, { path: "/b.ts" }],
      }),
    native: () =>
      fileChangePathsNative({
        type: "fileChange",
        status: "completed",
        changes: [{ path: "/a.ts" }, { path: "/b.ts" }],
      }),
  },
  {
    name: "failed-status",
    run: () => fileChangePaths({ type: "fileChange", status: "failed", changes: [{ path: "/a.ts" }] }),
    native: () => fileChangePathsNative({ type: "fileChange", status: "failed", changes: [{ path: "/a.ts" }] }),
  },
  {
    name: "missing-paths",
    run: () => fileChangePaths({ type: "fileChange", status: "completed", changes: [{}, { path: "" }, { path: 3 }] }),
    native: () =>
      fileChangePathsNative({ type: "fileChange", status: "completed", changes: [{}, { path: "" }, { path: 3 }] }),
  },
  {
    name: "not-record",
    run: () => fileChangePaths(null),
    native: () => fileChangePathsNative(null),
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
    `${report.failed} thread-file-history-paths-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
