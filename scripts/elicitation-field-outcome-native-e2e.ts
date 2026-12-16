import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeAdapter } from "../src/backend/native-request";

const { elicitationFieldOutcomeNative } = nativeAdapter("agent/elicitation-field-outcome").api;

import type { ElicitationFieldValue } from "../src/backend/agent/prompts";

function elicitationFieldOutcomeDecision(
  entries: readonly { id: string; value: ElicitationFieldValue }[],
  required: readonly string[],
): { action: "accept" | "decline"; content: DynamicRecord | null; _meta: DynamicRecord | null } {
  const native = elicitationFieldOutcomeNative(entries, required);
  if (native !== undefined) {
    if (native.action === "decline") return { action: "decline", content: null, _meta: null };
    if (native.action === "accept" && isDynamicRecord(native.content)) {
      return { action: "accept", content: native.content, _meta: null };
    }
  }
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "elicitation-field-outcome-native-e2e");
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
  process.env.OPENBOT_ELICITATION_FIELD_OUTCOME_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_ELICITATION_FIELD_OUTCOME_DISABLED;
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
    name: "field-accept",
    run: () => elicitationFieldOutcomeDecision([{ id: "name", value: "Ada" }], ["name"]),
    native: () => elicitationFieldOutcomeNative([{ id: "name", value: "Ada" }], ["name"]),
  },
  {
    name: "field-missing-required",
    run: () => elicitationFieldOutcomeDecision([{ id: "name", value: "Ada" }], ["email"]),
    native: () => elicitationFieldOutcomeNative([{ id: "name", value: "Ada" }], ["email"]),
  },
  {
    name: "field-empty",
    run: () => elicitationFieldOutcomeDecision([], []),
    native: () => elicitationFieldOutcomeNative([], []),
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
    `${report.failed} elicitation-field-outcome-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
