import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { refusedKindAllNative } from "../src/backend/agent/refused-kind-native";
import { refusedSessionFailureDecision } from "../src/backend/agent/thread-items";

function refusalText(code: string | undefined): string | null | undefined {
  if (code === undefined) return undefined;
  return code === "none" ? null : code;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "refused-kind-native-e2e");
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
  process.env.OPENBOT_REFUSED_KIND_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_REFUSED_KIND_DISABLED;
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
    name: "refused-none",
    run: () => refusedSessionFailureDecision("claude", "plain message"),
    native: () =>
      refusalText(
        refusedKindAllNative({
          provider: "claude",
          imageLimitRepeated: false,
          foreign: false,
          blankHistory: false,
          codexUnstored: false,
          codexBare: false,
          codexAudio: false,
          imageTooSmall: false,
          imageTooLarge: false,
          imageCount: false,
          imageUnreadable: false,
          bodyLimit: false,
          opencodeUnreadable: false,
          turnLimit: false,
          rejectedOpenCode: false,
          refusedOpenCodeInput: false,
          rejectedAntigravity: false,
          antigravityHistory: false,
          stuckAcp: false,
          failedCompaction: false,
          museMcp: false,
          missingClaude: false,
          missingOpenCode: false,
          claudeOverflow: false,
          piOverflow: false,
        }),
      ),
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
  throw new Error(`${report.failed} refused-kind-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
