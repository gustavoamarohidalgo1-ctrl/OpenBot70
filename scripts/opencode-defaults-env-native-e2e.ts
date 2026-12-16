import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NativeRecord } from "../src/backend/native-protocol";
import { defaultsEnvDecisionNative } from "../src/backend/opencode-defaults-env-native";

function defaultsEnvDecision(input: NativeRecord<"OpencodeAgentDefaultsDefaultsEnvDecisionInput">): {
  returnEmpty: boolean;
  fileChoice: string;
} {
  const native = defaultsEnvDecisionNative(input);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "opencode-defaults-env-native-e2e");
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
  process.env.OPENBOT_OPENCODE_DEFAULTS_ENV_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_OPENCODE_DEFAULTS_ENV_DISABLED;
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
    name: "no-state-dir",
    run: () =>
      defaultsEnvDecision({
        hasStateDir: false,
        hasConfigEnv: false,
        rulesPresent: true,
        ruleLayerNull: false,
        secondMajor: true,
        asksBeforeChanges: false,
      }),
    native: () =>
      defaultsEnvDecisionNative({
        hasStateDir: false,
        hasConfigEnv: false,
        rulesPresent: true,
        ruleLayerNull: false,
        secondMajor: true,
        asksBeforeChanges: false,
      }),
  },
  {
    name: "second-major-rules",
    run: () =>
      defaultsEnvDecision({
        hasStateDir: true,
        hasConfigEnv: false,
        rulesPresent: true,
        ruleLayerNull: true,
        secondMajor: true,
        asksBeforeChanges: true,
      }),
    native: () =>
      defaultsEnvDecisionNative({
        hasStateDir: true,
        hasConfigEnv: false,
        rulesPresent: true,
        ruleLayerNull: true,
        secondMajor: true,
        asksBeforeChanges: true,
      }),
  },
  {
    name: "no-rules",
    run: () =>
      defaultsEnvDecision({
        hasStateDir: true,
        hasConfigEnv: false,
        rulesPresent: false,
        ruleLayerNull: true,
        secondMajor: false,
        asksBeforeChanges: false,
      }),
    native: () =>
      defaultsEnvDecisionNative({
        hasStateDir: true,
        hasConfigEnv: false,
        rulesPresent: false,
        ruleLayerNull: true,
        secondMajor: false,
        asksBeforeChanges: false,
      }),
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
    `${report.failed} opencode-defaults-env-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
