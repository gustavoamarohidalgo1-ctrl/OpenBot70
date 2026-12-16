import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDamagedDatabaseCodeNative } from "../src/backend/damaged-database-code-native";
import { isDamagedDatabaseCode } from "../src/backend/database/database-check-worker";

const outDir = join(import.meta.dir, "..", ".openbot-build", "damaged-database-code-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly code: number | undefined;
}

const cases: Case[] = [
  { name: "eleven", code: 11 },
  { name: "twentysix", code: 26 },
  { name: "eleven-extended", code: 267 },
  { name: "twentysix-extended", code: 538 },
  { name: "zero", code: 0 },
  { name: "other", code: 5 },
  { name: "negative", code: -1 },
  { name: "undefined", code: undefined },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_DAMAGED_DATABASE_CODE_DISABLED = "1";
  const expected = isDamagedDatabaseCode(entry.code);
  delete process.env.OPENBOT_DAMAGED_DATABASE_CODE_DISABLED;
  const native = isDamagedDatabaseCodeNative(entry.code);
  const wired = isDamagedDatabaseCode(entry.code);
  process.env.OPENBOT_DAMAGED_DATABASE_CODE_DISABLED = "1";
  const fallback = isDamagedDatabaseCode(entry.code);
  delete process.env.OPENBOT_DAMAGED_DATABASE_CODE_DISABLED;
  const pass = wired === expected && fallback === expected && native === expected;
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
  throw new Error(`${report.failed} damaged database code case(s) differ. See ${join(outDir, "report.json")}`);
}
