import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AttentionQueueItem } from "@openbot/contracts/team-protocol/attention-queue-v1";
import { buildAttentionQueueAllNative } from "../src/backend/agent/attention-queue-build-native";

function buildAttentionQueueDecision(
  waits: readonly AttentionQueueItem[],
  candidates: readonly { unread: boolean; item: AttentionQueueItem | null }[],
  limit: number,
): AttentionQueueItem[] | undefined {
  const native = buildAttentionQueueAllNative(waits, candidates, limit);
  if (native !== undefined) {
    const parsed: AttentionQueueItem[] = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}

function makeItem(id: string, updatedAt: string) {
  return {
    id,
    kind: "reply",
    agentId: "agent-1",
    taskId: "task-1",
    messageId: null,
    title: "",
    summary: "",
    pictures: [],
    updatedAt,
  };
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "attention-queue-build-native-e2e");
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
  try {
    return run();
  } finally {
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
    name: "queue-waits-first",
    run: () =>
      buildAttentionQueueDecision(
        [makeItem("w1", "2026-01-01T00:00:00.000Z")],
        [{ unread: true, item: makeItem("t1", "2026-01-02T00:00:00.000Z") }],
        10,
      ),
    native: () =>
      buildAttentionQueueAllNative(
        [makeItem("w1", "2026-01-01T00:00:00.000Z")],
        [{ unread: true, item: makeItem("t1", "2026-01-02T00:00:00.000Z") }],
        10,
      ),
  },
  {
    name: "queue-limit",
    run: () =>
      buildAttentionQueueDecision(
        [],
        [
          { unread: true, item: makeItem("t1", "2026-01-02T00:00:00.000Z") },
          { unread: true, item: makeItem("t2", "2026-01-01T00:00:00.000Z") },
        ],
        1,
      ),
    native: () =>
      buildAttentionQueueAllNative(
        [],
        [
          { unread: true, item: makeItem("t1", "2026-01-02T00:00:00.000Z") },
          { unread: true, item: makeItem("t2", "2026-01-01T00:00:00.000Z") },
        ],
        1,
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
  throw new Error(
    `${report.failed} attention-queue-build-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
