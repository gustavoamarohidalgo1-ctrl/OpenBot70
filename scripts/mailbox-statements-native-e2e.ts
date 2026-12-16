import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { nativeAdapter } from "../src/backend/native-request";

const callNative19 = nativeAdapter("mailbox-statements", () =>
  resolve(import.meta.dirname, "../../native/target/release"),
);
const operations = callNative19.exports;
const mailboxStatementsOps = operations;

function mailboxStatementDecision(key: string): string | null {
  const native = mailboxStatementsOps.mailboxStatementAllNative(key);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "mailbox-statements-native-e2e");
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
  process.env.OPENBOT_MAILBOX_STATEMENTS_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_MAILBOX_STATEMENTS_DISABLED;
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
    name: "statement-delete",
    run: () => mailboxStatementDecision("messageDelete"),
    native: () => mailboxStatementsOps.mailboxStatementAllNative("messageDelete"),
  },
  {
    name: "statement-upsert",
    run: () => mailboxStatementDecision("messageUpsert"),
    native: () => mailboxStatementsOps.mailboxStatementAllNative("messageUpsert"),
  },
  {
    name: "statement-unknown",
    run: () => mailboxStatementDecision("nope"),
    native: () => mailboxStatementsOps.mailboxStatementAllNative("nope"),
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
  throw new Error(`${report.failed} mailbox-statements-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
