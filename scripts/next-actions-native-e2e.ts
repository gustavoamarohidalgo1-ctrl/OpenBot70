import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nativeAdapter } from "../src/backend/native-request";

const operations = nativeAdapter("workflows/next-actions").exports;
const nextActionsOps = operations;

const outDir = join(import.meta.dir, "..", ".openbot-build", "next-actions-native-e2e");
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
  process.env.OPENBOT_NEXT_ACTIONS_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_NEXT_ACTIONS_DISABLED;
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
    name: "next-actions-chain",
    run: () =>
      nextActionsOps.nextActionsAllNative([
        {
          nodeId: "a",
          open: false,
          hasCurrent: false,
          ahead: [],
          backFresh: false,
          outside: false,
          answered: false,
          inputs: [],
        },
        {
          nodeId: "b",
          open: false,
          hasCurrent: false,
          ahead: [{ from: "a", newer: false, fresh: false, waiting: true }],
          backFresh: false,
          outside: false,
          answered: false,
          inputs: [],
        },
      ]),
    native: () =>
      nextActionsOps.nextActionsAllNative([
        {
          nodeId: "a",
          open: false,
          hasCurrent: false,
          ahead: [],
          backFresh: false,
          outside: false,
          answered: false,
          inputs: [],
        },
        {
          nodeId: "b",
          open: false,
          hasCurrent: false,
          ahead: [{ from: "a", newer: false, fresh: false, waiting: true }],
          backFresh: false,
          outside: false,
          answered: false,
          inputs: [],
        },
      ]),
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
  throw new Error(`${report.failed} next-actions-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
