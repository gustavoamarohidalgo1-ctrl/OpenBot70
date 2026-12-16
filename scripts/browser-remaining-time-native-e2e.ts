import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deadlineExpiredNative, remainingMsNative } from "../src/backend/browser-remaining-time-native";
import { deadlineExpired, remainingMs } from "../src/backend/browser-tab-operations";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-remaining-time-native-e2e");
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
  process.env.OPENBOT_BROWSER_REMAINING_TIME_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_BROWSER_REMAINING_TIME_DISABLED;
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
    name: "remaining-positive",
    run: () => remainingMs(5000, 1200),
    native: () => remainingMsNative(5000, 1200),
  },
  {
    name: "remaining-negative",
    run: () => remainingMs(100, 250),
    native: () => remainingMsNative(100, 250),
  },
  {
    name: "expired-at-zero",
    run: () => deadlineExpired(0),
    native: () => deadlineExpiredNative(0),
  },
  {
    name: "not-expired",
    run: () => deadlineExpired(5),
    native: () => deadlineExpiredNative(5),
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
  throw new Error(`${report.failed} browser-remaining-time case(s) differ. See ${join(outDir, "report.json")}`);
}
