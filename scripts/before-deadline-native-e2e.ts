import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deadlinePassedNative } from "../src/backend/before-deadline-native";
import { assertBeforeDeadline } from "../src/backend/browser-cdp-values";

const outDir = join(import.meta.dir, "..", ".openbot-build", "before-deadline-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly now: number;
  readonly deadline: number | null;
  readonly expected: boolean;
}

const cases: Case[] = [
  { name: "no-deadline", now: 1000, deadline: null, expected: false },
  { name: "future", now: 1000, deadline: 2000, expected: false },
  { name: "past", now: 3000, deadline: 2000, expected: true },
  { name: "equal", now: 2000, deadline: 2000, expected: true },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = deadlinePassedNative(entry.now, entry.deadline);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
function throws(deadline: number | undefined): boolean {
  try {
    assertBeforeDeadline(deadline);
    return false;
  } catch {
    return true;
  }
}
process.env.OPENBOT_BEFORE_DEADLINE_DISABLED = "1";
const expectedPast = throws(Date.now() - 1000);
const expectedFuture = throws(Date.now() + 60000);
const expectedNone = throws(undefined);
delete process.env.OPENBOT_BEFORE_DEADLINE_DISABLED;
const wiredPast = throws(Date.now() - 1000);
const wiredFuture = throws(Date.now() + 60000);
const wiredNone = throws(undefined);
process.env.OPENBOT_BEFORE_DEADLINE_DISABLED = "1";
const fallbackPast = throws(Date.now() - 1000);
const fallbackFuture = throws(Date.now() + 60000);
const fallbackNone = throws(undefined);
delete process.env.OPENBOT_BEFORE_DEADLINE_DISABLED;
results.push({
  name: "wired-throws",
  pass:
    wiredPast === expectedPast &&
    fallbackPast === expectedPast &&
    wiredFuture === expectedFuture &&
    fallbackFuture === expectedFuture &&
    wiredNone === expectedNone &&
    fallbackNone === expectedNone &&
    expectedPast === true &&
    expectedFuture === false &&
    expectedNone === false,
  nativeUsed: true,
});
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
  throw new Error(`${report.failed} before deadline case(s) differ. See ${join(outDir, "report.json")}`);
}
