import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { quietTeammateTurnDecision } from "../src/backend/agent/routine-quiet-runs";
import { quietTeammateTurnNative } from "../src/backend/quiet-teammate-turn-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "quiet-teammate-turn-native-e2e");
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
  process.env.OPENBOT_QUIET_TEAMMATE_TURN_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_QUIET_TEAMMATE_TURN_DISABLED;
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
    name: "quiet-delivery",
    run: () => quietTeammateTurnDecision(true, false, false),
    native: () => quietTeammateTurnNative(true, false, false),
  },
  {
    name: "answered-request",
    run: () => quietTeammateTurnDecision(false, true, true),
    native: () => quietTeammateTurnNative(false, true, true),
  },
  {
    name: "unanswered-request",
    run: () => quietTeammateTurnDecision(false, true, false),
    native: () => quietTeammateTurnNative(false, true, false),
  },
  {
    name: "plain-turn",
    run: () => quietTeammateTurnDecision(false, false, false),
    native: () => quietTeammateTurnNative(false, false, false),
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
  throw new Error(`${report.failed} quiet-teammate-turn-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
