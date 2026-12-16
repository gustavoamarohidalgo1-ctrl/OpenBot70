import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as conversationPruneOps } from "../src/backend/database/conversation-prune-native";
import type { NativeRecord } from "../src/backend/native-protocol";

function pruneStatementsDecision(): NativeRecord<"PruneStatementsDecision"> {
  const native = conversationPruneOps.conversationPruneAllNative();
  if (native !== undefined) {
    const parsed: { supersededFragment: string; deleteActivitiesSql: string; deleteEventsSql: string } = JSON.parse(
      JSON.stringify(native),
    );
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "conversation-prune-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function withDisabled<T>(run: () => T): T {
  process.env.OPENBOT_CONVERSATION_PRUNE_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_CONVERSATION_PRUNE_DISABLED;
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

const expected = withDisabled(() => pruneStatementsDecision());
const native = conversationPruneOps.conversationPruneAllNative();
const wired = pruneStatementsDecision();
const fallback = withDisabled(() => pruneStatementsDecision());
const results: CaseResult[] = [
  {
    name: "prune-statements",
    pass: matches(native, expected) && matches(wired, expected) && matches(fallback, expected),
    nativeUsed: native !== undefined,
  },
  {
    name: "prune-fragment",
    pass:
      typeof expected.supersededFragment === "string" &&
      expected.supersededFragment.includes("aggregate_type = 'thread'") &&
      expected.deleteEventsSql.includes("RETURNING command_id"),
    nativeUsed: native !== undefined,
  },
];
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
  throw new Error(`${report.failed} conversation-prune-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
