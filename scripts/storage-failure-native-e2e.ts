import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isStorageFailure } from "../src/backend/agent/delta-buffer";
import { isStorageFailureNative } from "../src/backend/agent/storage-failure-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "storage-failure-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly error: unknown;
  readonly code: string | null;
  readonly errcode: number | null;
}

const cases: Case[] = [
  {
    name: "disk-full",
    error: Object.assign(new Error("disk"), { code: "ERR_SQLITE_ERROR", errcode: 13 }),
    code: "ERR_SQLITE_ERROR",
    errcode: 13,
  },
  {
    name: "extended-code",
    error: Object.assign(new Error("disk"), { code: "ERR_SQLITE_ERROR", errcode: 267 }),
    code: "ERR_SQLITE_ERROR",
    errcode: 267,
  },
  {
    name: "busy",
    error: Object.assign(new Error("busy"), { code: "ERR_SQLITE_ERROR", errcode: 5 }),
    code: "ERR_SQLITE_ERROR",
    errcode: 5,
  },
  {
    name: "other-code",
    error: Object.assign(new Error("x"), { code: "ERR_SQLITE_ERROR", errcode: 19 }),
    code: "ERR_SQLITE_ERROR",
    errcode: 19,
  },
  {
    name: "wrong-code",
    error: Object.assign(new Error("x"), { code: "OTHER", errcode: 13 }),
    code: "OTHER",
    errcode: 13,
  },
  { name: "plain-error", error: new Error("x"), code: null, errcode: null },
  { name: "not-error", error: { code: "ERR_SQLITE_ERROR", errcode: 13 }, code: null, errcode: null },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_STORAGE_FAILURE_DISABLED = "1";
  const expected = isStorageFailure(entry.error);
  delete process.env.OPENBOT_STORAGE_FAILURE_DISABLED;
  const native = entry.error instanceof Error ? isStorageFailureNative(entry.code, entry.errcode) : undefined;
  const wired = isStorageFailure(entry.error);
  process.env.OPENBOT_STORAGE_FAILURE_DISABLED = "1";
  const fallback = isStorageFailure(entry.error);
  delete process.env.OPENBOT_STORAGE_FAILURE_DISABLED;
  const pass = wired === expected && fallback === expected && (native === undefined || native === expected);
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
  throw new Error(`${report.failed} storage failure case(s) differ. See ${join(outDir, "report.json")}`);
}
