import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ArchiveDecisionAction,
  archiveDecisionNative,
  type SettlesDecision,
  settlesNative,
} from "../src/backend/agent/codex-archive-retries-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "codex-archive-retries-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const archiveCases: Array<{
  name: string;
  input: Parameters<typeof archiveDecisionNative>[0];
  expected: ArchiveDecisionAction;
}> = [
  {
    name: "success-done",
    input: { failurePresent: false, inUse: false, hasNewest: true },
    expected: "done",
  },
  {
    name: "success-no-newest-capability",
    input: { failurePresent: false, inUse: false, hasNewest: false },
    expected: "done",
  },
  {
    name: "in-use-schedule",
    input: { failurePresent: true, inUse: true, hasNewest: true },
    expected: "schedule",
  },
  {
    name: "in-use-no-capability",
    input: { failurePresent: true, inUse: true, hasNewest: false },
    expected: "log",
  },
  {
    name: "other-failure-log",
    input: { failurePresent: true, inUse: false, hasNewest: true },
    expected: "log",
  },
  {
    name: "other-failure-no-capability",
    input: { failurePresent: true, inUse: false, hasNewest: false },
    expected: "log",
  },
];

for (const entry of archiveCases) {
  const native = archiveDecisionNative(entry.input);
  record(`archive:${entry.name}`, native === entry.expected, native !== undefined);
}

const settlesCases: Array<{
  name: string;
  input: Parameters<typeof settlesNative>[0];
  expected: SettlesDecision;
}> = [
  {
    name: "no-capability",
    input: {
      hasNewest: false,
      newestFailed: false,
      newestMissing: false,
      newestEqualsTurn: true,
      archiveKind: "success",
    },
    expected: { settles: false, logKeptReplaced: false, logFailure: false },
  },
  {
    name: "newest-failed-missing",
    input: { hasNewest: true, newestFailed: true, newestMissing: true, newestEqualsTurn: false, archiveKind: "none" },
    expected: { settles: true, logKeptReplaced: false, logFailure: false },
  },
  {
    name: "newest-failed-other",
    input: { hasNewest: true, newestFailed: true, newestMissing: false, newestEqualsTurn: false, archiveKind: "none" },
    expected: { settles: false, logKeptReplaced: false, logFailure: false },
  },
  {
    name: "replaced-turn",
    input: { hasNewest: true, newestFailed: false, newestMissing: false, newestEqualsTurn: false, archiveKind: "none" },
    expected: { settles: true, logKeptReplaced: true, logFailure: false },
  },
  {
    name: "archive-success",
    input: {
      hasNewest: true,
      newestFailed: false,
      newestMissing: false,
      newestEqualsTurn: true,
      archiveKind: "success",
    },
    expected: { settles: true, logKeptReplaced: false, logFailure: false },
  },
  {
    name: "archive-missing",
    input: {
      hasNewest: true,
      newestFailed: false,
      newestMissing: false,
      newestEqualsTurn: true,
      archiveKind: "missing",
    },
    expected: { settles: true, logKeptReplaced: false, logFailure: false },
  },
  {
    name: "archive-in-use",
    input: { hasNewest: true, newestFailed: false, newestMissing: false, newestEqualsTurn: true, archiveKind: "inUse" },
    expected: { settles: false, logKeptReplaced: false, logFailure: false },
  },
  {
    name: "archive-other-logs",
    input: { hasNewest: true, newestFailed: false, newestMissing: false, newestEqualsTurn: true, archiveKind: "other" },
    expected: { settles: false, logKeptReplaced: false, logFailure: true },
  },
];

for (const entry of settlesCases) {
  const native = settlesNative(entry.input);
  record(`settles:${entry.name}`, same(native, entry.expected), native !== undefined);
}

process.env.OPENBOT_CODEX_ARCHIVE_RETRIES_DISABLED = "1";
const disabledArchive = archiveDecisionNative({ failurePresent: true, inUse: true, hasNewest: true });
const disabledSettles = settlesNative({
  hasNewest: true,
  newestFailed: false,
  newestMissing: false,
  newestEqualsTurn: true,
  archiveKind: "success",
});
delete process.env.OPENBOT_CODEX_ARCHIVE_RETRIES_DISABLED;
record("disabled:facade-fallback", disabledArchive === undefined && disabledSettles === undefined, false);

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
  throw new Error(`${report.failed} codex archive retries case(s) differ. See ${join(outDir, "report.json")}`);
}
