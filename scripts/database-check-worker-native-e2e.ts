import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkResult, isDamagedDatabaseCode, redactDatabasePath } from "../src/backend/database/database-check-worker";
import { operations as databaseCheckWorkerOps } from "../src/backend/database/database-check-worker-native";

function codeOrZero(message: unknown): number {
  const native = databaseCheckWorkerOps.codeOrZeroNative(message);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function isProblemsMessage(message: unknown): boolean {
  const native = databaseCheckWorkerOps.isProblemsMessageNative(message);

  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function nativeResult(message: unknown, databasePath: string): readonly unknown[] | null | undefined {
  const decision = databaseCheckWorkerOps.checkResultNative(
    message,
    databasePath,
    databasePath.split("/").pop() ?? databasePath,
  );
  if (decision === undefined) return undefined;
  if (decision.outcome === "problems") return decision.problems;
  if (decision.outcome === "damaged") return [decision.failure];
  return null;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "database-check-worker-native-e2e");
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
  process.env.OPENBOT_DATABASE_CHECK_WORKER_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_DATABASE_CHECK_WORKER_DISABLED;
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
    name: "problems",
    run: () => checkResult({ problems: ["ok"] }, "/data/openbot.db"),
    native: () => nativeResult({ problems: ["ok"] }, "/data/openbot.db"),
  },
  {
    name: "damaged-code",
    run: () => checkResult({ failure: "bad /data/openbot.db here", code: 11 }, "/data/openbot.db"),
    native: () => nativeResult({ failure: "bad /data/openbot.db here", code: 11 }, "/data/openbot.db"),
  },
  {
    name: "damaged-masked-code",
    run: () => checkResult({ failure: "disk error", code: 267 }, "/data/openbot.db"),
    native: () => nativeResult({ failure: "disk error", code: 267 }, "/data/openbot.db"),
  },
  {
    name: "other-code",
    run: () => checkResult({ failure: "nope", code: 5 }, "/data/openbot.db"),
    native: () => nativeResult({ failure: "nope", code: 5 }, "/data/openbot.db"),
  },
  {
    name: "no-fields",
    run: () => checkResult({}, "/data/openbot.db"),
    native: () => nativeResult({}, "/data/openbot.db"),
  },
  {
    name: "text-message",
    run: () => checkResult("text", "/data/openbot.db"),
    native: () => nativeResult("text", "/data/openbot.db"),
  },
  {
    name: "null-message",
    run: () => checkResult(null, "/data/openbot.db"),
    native: () => nativeResult(null, "/data/openbot.db"),
  },
  {
    name: "redact-path-twice",
    run: () => redactDatabasePath("bad /data/openbot.db and /data/openbot.db", "/data/openbot.db"),
    native: () =>
      databaseCheckWorkerOps.redactDatabasePathNative(
        "bad /data/openbot.db and /data/openbot.db",
        "/data/openbot.db",
        "openbot.db",
      ),
  },
  {
    name: "redact-path-absent",
    run: () => redactDatabasePath("no path here", "/data/openbot.db"),
    native: () => databaseCheckWorkerOps.redactDatabasePathNative("no path here", "/data/openbot.db", "openbot.db"),
  },
  {
    name: "code-present",
    run: () => codeOrZero({ code: 26 }),
    native: () => databaseCheckWorkerOps.codeOrZeroNative({ code: 26 }),
  },
  {
    name: "code-wrong-type",
    run: () => codeOrZero({ code: "26" }),
    native: () => databaseCheckWorkerOps.codeOrZeroNative({ code: "26" }),
  },
  {
    name: "code-missing",
    run: () => codeOrZero({}),
    native: () => databaseCheckWorkerOps.codeOrZeroNative({}),
  },
  {
    name: "damaged-masked",
    run: () => isDamagedDatabaseCode(267),
    native: () => databaseCheckWorkerOps.isDamagedCodeNative(267),
  },
  {
    name: "damaged-other",
    run: () => isDamagedDatabaseCode(5),
    native: () => databaseCheckWorkerOps.isDamagedCodeNative(5),
  },
  {
    name: "problems-message-yes",
    run: () => isProblemsMessage({ problems: ["ok"] }),
    native: () => databaseCheckWorkerOps.isProblemsMessageNative({ problems: ["ok"] }),
  },
  {
    name: "problems-message-no",
    run: () => isProblemsMessage({ failure: "x" }),
    native: () => databaseCheckWorkerOps.isProblemsMessageNative({ failure: "x" }),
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
    `${report.failed} database-check-worker-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
