import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { socksStepDecision } from "../src/backend/browser-profiles/browser-proxy-relay";
import { socksStepDecisionNative } from "../src/backend/browser-profiles/socks-step-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "socks-step-native-e2e");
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
  process.env.OPENBOT_SOCKS_STEP_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_SOCKS_STEP_DISABLED;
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
    name: "greeting-ok",
    run: () => socksStepDecision(0, [5, 2]),
    native: () => socksStepDecisionNative(0, [5, 2]),
  },
  {
    name: "greeting-short",
    run: () => socksStepDecision(0, [5]),
    native: () => socksStepDecisionNative(0, [5]),
  },
  {
    name: "auth-refused",
    run: () => socksStepDecision(1, [1, 1]),
    native: () => socksStepDecisionNative(1, [1, 1]),
  },
  {
    name: "reply-ipv4",
    run: () => socksStepDecision(2, [5, 0, 0, 1, 127, 0, 0, 1, 0, 80]),
    native: () => socksStepDecisionNative(2, [5, 0, 0, 1, 127, 0, 0, 1, 0, 80]),
  },
  {
    name: "reply-short",
    run: () => socksStepDecision(2, [5, 0, 0, 1]),
    native: () => socksStepDecisionNative(2, [5, 0, 0, 1]),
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
  throw new Error(`${report.failed} socks-step-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
