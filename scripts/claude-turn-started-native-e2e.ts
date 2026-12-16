import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { timestampSeconds, turnStartedAt } from "../src/backend/claude-history";
import { turnStartedAtNative } from "../src/backend/claude-turn-started-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-turn-started-native-e2e");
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
  process.env.OPENBOT_CLAUDE_TURN_STARTED_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_CLAUDE_TURN_STARTED_DISABLED;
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
    name: "timestamp-present",
    run: () => turnStartedAt("2024-01-01T00:00:00.000Z", 7),
    native: () => turnStartedAtNative(timestampSeconds("2024-01-01T00:00:00.000Z") ?? null, 7),
  },
  {
    name: "timestamp-null",
    run: () => turnStartedAt(null, 7),
    native: () => turnStartedAtNative(null, 7),
  },
  {
    name: "timestamp-invalid",
    run: () => turnStartedAt("not-a-date", 9),
    native: () => turnStartedAtNative(timestampSeconds("not-a-date") ?? null, 9),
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
  throw new Error(`${report.failed} claude-turn-started-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
