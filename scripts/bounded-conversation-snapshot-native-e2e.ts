import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as boundedConversationSnapshotOps } from "../src/backend/agent/bounded-conversation-snapshot-native";

function boundedSnapshotDecision(
  input: Parameters<typeof boundedConversationSnapshotOps.boundedSnapshotDecisionNative>[0],
) {
  const native = boundedConversationSnapshotOps.boundedSnapshotDecisionNative(input);
  if (native !== undefined) return JSON.parse(JSON.stringify(native));
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "bounded-conversation-snapshot-native-e2e");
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
  process.env.OPENBOT_BOUNDED_CONVERSATION_SNAPSHOT_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_BOUNDED_CONVERSATION_SNAPSHOT_DISABLED;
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
    name: "bounded-keep-all",
    run: () =>
      boundedSnapshotDecision({
        messages: [
          { id: "a", active: false, bytes: 10 },
          { id: "b", active: false, bytes: 10 },
        ],
        outsideIds: [],
        messageLimit: 50,
        cacheLimit: 1000000,
        baseBytes: 100,
        completedIds: ["a", "b"],
        recentIds: ["a", "b"],
        keptByCount: [],
      }),
    native: () =>
      boundedConversationSnapshotOps.boundedSnapshotDecisionNative({
        messages: [
          { id: "a", active: false, bytes: 10 },
          { id: "b", active: false, bytes: 10 },
        ],
        outsideIds: [],
        messageLimit: 50,
        cacheLimit: 1000000,
        baseBytes: 100,
        completedIds: ["a", "b"],
        recentIds: ["a", "b"],
        keptByCount: [],
      }),
  },
  {
    name: "bounded-trim-oldest",
    run: () =>
      boundedSnapshotDecision({
        messages: [
          { id: "a", active: false, bytes: 100 },
          { id: "b", active: false, bytes: 100 },
          { id: "c", active: false, bytes: 100 },
        ],
        outsideIds: [],
        messageLimit: 50,
        cacheLimit: 250,
        baseBytes: 0,
        completedIds: ["a", "b", "c"],
        recentIds: ["c"],
        keptByCount: [["b", "c"], ["c"]],
      }),
    native: () =>
      boundedConversationSnapshotOps.boundedSnapshotDecisionNative({
        messages: [
          { id: "a", active: false, bytes: 100 },
          { id: "b", active: false, bytes: 100 },
          { id: "c", active: false, bytes: 100 },
        ],
        outsideIds: [],
        messageLimit: 50,
        cacheLimit: 250,
        baseBytes: 0,
        completedIds: ["a", "b", "c"],
        recentIds: ["c"],
        keptByCount: [["b", "c"], ["c"]],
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
    `${report.failed} bounded-conversation-snapshot-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
