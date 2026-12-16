import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { piRefusalReasonDecision } from "../src/backend/pi-client";
import { refusalReasonAllNative } from "../src/backend/pi-refusal-reason-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "refusal-reason-native-e2e");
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
  process.env.OPENBOT_REFUSAL_REASON_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_REFUSAL_REASON_DISABLED;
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
    name: "reason-collapse",
    run: () => piRefusalReasonDecision("  too   many\nrequests.  "),
    native: () => refusalReasonAllNative("too many requests", 300),
  },
  {
    name: "reason-status-code",
    run: () => piRefusalReasonDecision("status code (no body)"),
    native: () => refusalReasonAllNative("status code (no body)", 300),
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
  throw new Error(`${report.failed} refusal-reason-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
