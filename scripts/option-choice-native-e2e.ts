import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { WORKFLOW_MEDIA_OPTION_TEXT_MAX, WORKFLOW_MEDIA_OPTION_VALUES_MAX } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeAdapter } from "../src/backend/native-request";

const { optionChoiceAllNative } = nativeAdapter("workflows/option-choice", () =>
  resolve(import.meta.dirname, "../native/target/release"),
).api;

const NEEDS_MORE = new Set(["custom", "user"]);

import type { WorkflowMediaOption } from "@openbot/contracts/ipc";
import { CANVAS_DEFAULTS } from "../src/backend/workflows/higgsfield-catalog";

const SERVICE_CHOICE = "auto";

function optionChoiceDecision(
  parameter: DynamicRecord,
): { option: WorkflowMediaOption; sent: Record<string, string | boolean> } | null {
  const native = optionChoiceAllNative({
    parameter,
    needsMore: [...NEEDS_MORE],
    canvasDefaults: CANVAS_DEFAULTS,
    serviceChoice: SERVICE_CHOICE,
    maxValues: WORKFLOW_MEDIA_OPTION_VALUES_MAX,
    maxText: WORKFLOW_MEDIA_OPTION_TEXT_MAX,
  });
  if (native === null) return null;
  if (native) {
    const parsed: { option: WorkflowMediaOption; sent: Record<string, string | boolean> } = JSON.parse(
      JSON.stringify(native),
    );
    return parsed;
  }
  return null;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "option-choice-native-e2e");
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
    name: "choice-switch-bool-type",
    run: () => optionChoiceDecision({ name: "sound", type: "boolean", default: true }),
    native: () =>
      optionChoiceAllNative({
        parameter: { name: "sound", type: "boolean", default: true },
        needsMore: ["custom", "user"],
        canvasDefaults: { bitrate_mode: "high" },
        serviceChoice: "auto",
        maxValues: WORKFLOW_MEDIA_OPTION_VALUES_MAX,
        maxText: WORKFLOW_MEDIA_OPTION_TEXT_MAX,
      }),
  },
  {
    name: "choice-listed",
    run: () => optionChoiceDecision({ name: "size", options: ["small", "large"], default: "large" }),
    native: () =>
      optionChoiceAllNative({
        parameter: { name: "size", options: ["small", "large"], default: "large" },
        needsMore: ["custom", "user"],
        canvasDefaults: { bitrate_mode: "high" },
        serviceChoice: "auto",
        maxValues: WORKFLOW_MEDIA_OPTION_VALUES_MAX,
        maxText: WORKFLOW_MEDIA_OPTION_TEXT_MAX,
      }),
  },
  {
    name: "choice-too-few",
    run: () => optionChoiceDecision({ name: "size", options: ["small"] }),
    native: () =>
      optionChoiceAllNative({
        parameter: { name: "size", options: ["small"] },
        needsMore: ["custom", "user"],
        canvasDefaults: { bitrate_mode: "high" },
        serviceChoice: "auto",
        maxValues: WORKFLOW_MEDIA_OPTION_VALUES_MAX,
        maxText: WORKFLOW_MEDIA_OPTION_TEXT_MAX,
      }),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const native = entry.native();
  const wired = entry.run();
  const expected = native;
  const pass = matches(wired, expected) && matches(native, expected);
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
  throw new Error(`${report.failed} option-choice-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
