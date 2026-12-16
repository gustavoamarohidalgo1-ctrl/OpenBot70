import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isProviderTimeoutDecision } from "../src/backend/agent/provider-status";
import { isProviderTimeoutDecisionNative } from "../src/backend/agent/provider-timeout-check-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-timeout-check-native-e2e");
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
  process.env.OPENBOT_PROVIDER_TIMEOUT_CHECK_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_PROVIDER_TIMEOUT_CHECK_DISABLED;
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
    name: "codex-timeout",
    run: () => isProviderTimeoutDecision(true, false, false),
    native: () => isProviderTimeoutDecisionNative(true, false, false),
  },
  {
    name: "request-timeout",
    run: () => isProviderTimeoutDecision(false, false, true),
    native: () => isProviderTimeoutDecisionNative(false, false, true),
  },
  {
    name: "no-timeout",
    run: () => isProviderTimeoutDecision(false, false, false),
    native: () => isProviderTimeoutDecisionNative(false, false, false),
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
  throw new Error(`${report.failed} provider-timeout-check case(s) differ. See ${join(outDir, "report.json")}`);
}
