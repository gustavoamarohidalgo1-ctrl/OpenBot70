import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reownDecision } from "../src/backend/browser-state";
import { reownDecisionNative } from "../src/backend/reown-tab-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "reown-tab-native-e2e");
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
  process.env.OPENBOT_REOWN_TAB_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_REOWN_TAB_DISABLED;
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
    name: "reown-unowned",
    run: () => reownDecision({ id: "t1", url: "https://x.test", ownerAgentId: null, ownerThreadId: null }, null),
    native: () =>
      reownDecisionNative({
        ownerAgentId: null,
        ownerThreadId: null,
        ownerFound: false,
        ownerId: null,
        ownerThread: null,
      }),
  },
  {
    name: "reown-found",
    run: () =>
      reownDecision(
        { id: "t1", url: "https://x.test", ownerAgentId: "old", ownerThreadId: "th1" },
        { id: "new", threadId: "th2" },
      ),
    native: () =>
      reownDecisionNative({
        ownerAgentId: "old",
        ownerThreadId: "th1",
        ownerFound: true,
        ownerId: "new",
        ownerThread: "th2",
      }),
  },
  {
    name: "reown-not-found",
    run: () => reownDecision({ id: "t1", url: "https://x.test", ownerAgentId: "old", ownerThreadId: null }, null),
    native: () =>
      reownDecisionNative({
        ownerAgentId: "old",
        ownerThreadId: null,
        ownerFound: false,
        ownerId: null,
        ownerThread: null,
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
  throw new Error(`${report.failed} reown-tab-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
