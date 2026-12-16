import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nativeAdapter } from "../src/backend/native-request";

const { historyStateRowsAllNative } = nativeAdapter("history-state-rows").api;

function historyStateRowsDecision(_rows: readonly { key: string; value: string }[]): unknown {
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "history-state-rows-native-e2e");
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
  process.env.OPENBOT_HISTORY_STATE_ROWS_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_HISTORY_STATE_ROWS_DISABLED;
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
    name: "history-state-ok",
    run: () =>
      historyStateRowsDecision([
        { key: "dev", value: "1" },
        { key: "ino", value: "2" },
        { key: "size", value: "3" },
        { key: "mtime_ms", value: "4" },
        { key: "prefix_hash", value: "abc" },
        { key: "scan_offset", value: "5" },
        { key: "scan_hash", value: "def" },
      ]),
    native: () =>
      historyStateRowsAllNative([
        { key: "dev", value: "1" },
        { key: "ino", value: "2" },
        { key: "size", value: "3" },
        { key: "mtime_ms", value: "4" },
        { key: "prefix_hash", value: "abc" },
        { key: "scan_offset", value: "5" },
        { key: "scan_hash", value: "def" },
      ]),
  },
  {
    name: "history-state-missing",
    run: () => historyStateRowsDecision([{ key: "dev", value: "1" }]),
    native: () => historyStateRowsAllNative([{ key: "dev", value: "1" }]),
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
  throw new Error(`${report.failed} history-state-rows-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
