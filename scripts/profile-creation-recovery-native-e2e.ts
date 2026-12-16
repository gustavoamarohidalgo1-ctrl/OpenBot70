import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parsePendingEntry } from "../src/backend/agent/profile-creation-recovery";
import { parsePendingEntryNative } from "../src/backend/agent/profile-creation-recovery-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "profile-creation-recovery-native-e2e");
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
  process.env.OPENBOT_PROFILE_CREATION_RECOVERY_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_PROFILE_CREATION_RECOVERY_DISABLED;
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
    name: "valid-agent",
    run: () =>
      parsePendingEntry(
        "agent-550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending",
        true,
      ),
    native: () =>
      parsePendingEntryNative(
        "agent-550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending",
        true,
      ),
  },
  {
    name: "valid-bot",
    run: () =>
      parsePendingEntry("bot-550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending", true),
    native: () =>
      parsePendingEntryNative(
        "bot-550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending",
        true,
      ),
  },
  {
    name: "wrong-suffix",
    run: () =>
      parsePendingEntry("agent-550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.done", true),
    native: () =>
      parsePendingEntryNative(
        "agent-550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.done",
        true,
      ),
  },
  {
    name: "extra-part",
    run: () =>
      parsePendingEntry(
        "agent-550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending.x",
        true,
      ),
    native: () =>
      parsePendingEntryNative(
        "agent-550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending.x",
        true,
      ),
  },
  {
    name: "not-file",
    run: () =>
      parsePendingEntry(
        "agent-550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending",
        false,
      ),
    native: () =>
      parsePendingEntryNative(
        "agent-550e8400-e29b-41d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending",
        false,
      ),
  },
  {
    name: "bad-version",
    run: () =>
      parsePendingEntry(
        "agent-550e8400-e29b-31d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending",
        true,
      ),
    native: () =>
      parsePendingEntryNative(
        "agent-550e8400-e29b-31d4-a716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending",
        true,
      ),
  },
  {
    name: "bad-variant",
    run: () =>
      parsePendingEntry(
        "agent-550e8400-e29b-41d4-c716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending",
        true,
      ),
    native: () =>
      parsePendingEntryNative(
        "agent-550e8400-e29b-41d4-c716-446655440000.550e8400-e29b-41d4-a716-446655440001.pending",
        true,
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
    `${report.failed} profile-creation-recovery-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
