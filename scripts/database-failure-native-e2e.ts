import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { databaseFailureNative } from "../src/backend/agent-data/agent-database-rules-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "database-failure-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
function check(name: string, pass: boolean, native: unknown): void {
  results.push({ name, pass, nativeUsed: native !== undefined });
}
const full = parseNative(
  databaseFailureNative({
    code: 13,
    message: "disk full",
    mode: "write",
    redactedMessage: "disk full",
    fullCode: 13,
    busyCode: 5,
    readonlyCode: 8,
  }),
);
check("size-limit", isDynamicRecord(full) && full.kind === "size-limit" && full.sqliteCode === 13, full);
const busy = parseNative(
  databaseFailureNative({
    code: 5,
    message: "locked",
    mode: "read",
    redactedMessage: "locked",
    fullCode: 13,
    busyCode: 5,
    readonlyCode: 8,
  }),
);
check("busy", isDynamicRecord(busy) && busy.kind === "busy", busy);
const other = parseNative(
  databaseFailureNative({
    code: 19,
    message: "constraint failed",
    mode: "read",
    redactedMessage: "constraint failed",
    fullCode: 13,
    busyCode: 5,
    readonlyCode: 8,
  }),
);
check(
  "sqlite-other",
  isDynamicRecord(other) && other.kind === "sqlite" && other.message === "constraint failed" && other.sqliteCode === 19,
  other,
);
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
  throw new Error(`${report.failed} database failure case(s) differ. See ${join(outDir, "report.json")}`);
}
