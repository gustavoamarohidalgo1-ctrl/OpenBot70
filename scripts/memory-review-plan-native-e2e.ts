import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MemoryReviewBaseEntry, MemoryReviewCall } from "../src/backend/agent/agent-memories";
import { memoryReviewPlanAllNative } from "../src/backend/agent/memory-review-plan-native";
import type { MemoryReviewOperation } from "../src/backend/agent/memory-review-prompt";
import { normalizeMemorySite, normalizeMemoryText } from "../src/backend/memory-store";
import type { NativeRecord } from "../src/backend/native-protocol";

function memoryReviewPlanDecision(
  input: NativeRecord<"MemoryReviewPlanDecisionInput", [MemoryReviewOperation, MemoryReviewBaseEntry]>,
): MemoryReviewCall[] {
  const native = memoryReviewPlanAllNative({
    epochMatches: input.epochMatches,
    operations: input.operations,
    baseEntries: input.base,
    currentUpdatedAt: { ...input.currentUpdatedAt },
    savedTexts: [...input.savedTexts],
  });
  if (native !== undefined) {
    const parsed: MemoryReviewCall[] = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  return [];
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "memory-review-plan-native-e2e");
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
  process.env.OPENBOT_MEMORY_REVIEW_PLAN_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_MEMORY_REVIEW_PLAN_DISABLED;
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

function siteOf(site: string | null | undefined): { site?: string } {
  const normalized = site ? normalizeMemorySite(site) : null;
  return normalized ? { site: normalized } : {};
}

const decisionInput: Parameters<typeof memoryReviewPlanDecision>[0] = {
  epochMatches: true,
  operations: [
    { type: "add", text: "Likes tea", inclusion: "essential" },
    { type: "forget", memoryId: "m1" },
    { type: "update", memoryId: "m2", text: "New text", site: "proj" },
    { type: "add", text: "Already saved", inclusion: "searchable" },
    { type: "forget", memoryId: "m3" },
  ],
  base: [
    { memoryId: "m1", userControlled: false, origin: "agent", updatedAt: "2026-01-01T00:00:00.000Z" },
    { memoryId: "m2", userControlled: false, origin: "agent", updatedAt: "2026-01-02T00:00:00.000Z" },
    { memoryId: "m3", userControlled: true, origin: "agent", updatedAt: "2026-01-03T00:00:00.000Z" },
  ],
  currentUpdatedAt: {
    m1: "2026-01-01T00:00:00.000Z",
    m2: "2026-01-02T00:00:00.000Z",
    m3: "2026-01-03T00:00:00.000Z",
  },
  savedTexts: [normalizeMemoryText("Already saved")],
};

const loaderInput = {
  epochMatches: true,
  operations: decisionInput.operations.map((operation) => ({
    type: operation.type,
    memoryId: operation.type === "add" ? null : operation.memoryId,
    text: operation.type === "forget" ? null : operation.text,
    inclusion: operation.type === "add" ? operation.inclusion : null,
    normalizedText: operation.type === "add" ? normalizeMemoryText(operation.text) : null,
    site: operation.type === "forget" ? {} : siteOf(operation.type === "add" ? operation.site : operation.site),
  })),
  base: Object.fromEntries(
    decisionInput.base.map((entry) => [
      entry.memoryId,
      { userControlled: entry.userControlled, origin: entry.origin, updatedAt: entry.updatedAt },
    ]),
  ),
  currentUpdatedAt: { ...decisionInput.currentUpdatedAt },
  savedTexts: [...decisionInput.savedTexts],
};

const cases: Case[] = [
  {
    name: "review-plan",
    run: () => memoryReviewPlanDecision(decisionInput),
    native: () => memoryReviewPlanAllNative(loaderInput),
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
  throw new Error(`${report.failed} memory-review-plan-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
