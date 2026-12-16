import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { WORKFLOW_MEDIA_ASPECTS, type WorkflowMediaAspect } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeAdapter } from "../src/backend/native-request";

const { canvasAspectsNative } = nativeAdapter("canvas-aspects").api;

import { numbers, range } from "../src/backend/workflows/higgsfield-catalog";
import * as higgsfieldNative from "../src/backend/workflows/higgsfield-catalog-native";
import { operations as higgsfieldValuesOps } from "../src/backend/workflows/higgsfield-values-native";

const callNative = nativeAdapter("workflows/higgsfield-values", () =>
  resolve(__dirname, "../../native/target/release"),
);

function canvasResolution(value: string): string {
  return higgsfieldValuesOps.canvasResolutionNative(value) ?? value.replace(/k$/u, "K");
}
const wholeNumber = (value: unknown): number | null => {
  const native = higgsfieldValuesOps.higgsWholeNumberNative(value);
  if (native !== undefined) return native;
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
};

const strings = (value: unknown): string[] => {
  const native = higgsfieldValuesOps.higgsStringsNative(value);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
};
function videoDurations(item: DynamicRecord, duration: DynamicRecord | undefined): number[] {
  const native = higgsfieldNative.operations.videoDurationsNative.document<number[]>("array", item, duration ?? null);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function canvasAspects(value: unknown): WorkflowMediaAspect[] {
  const values = strings(value);
  const native =
    canvasAspectsNative(values, WORKFLOW_MEDIA_ASPECTS) ??
    higgsfieldValuesOps.aspectsFilterNative(values, WORKFLOW_MEDIA_ASPECTS);
  if (native) {
    const parsed: WorkflowMediaAspect[] = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}

function videoDurationsAllNative(item: unknown, duration: unknown): number[] | undefined {
  const result = callNative({ op: "videoDurationsAll", item, duration: duration ?? null });
  if (result?.value === undefined || !Array.isArray(result.value)) return undefined;
  return result.value.filter((entry): entry is number => typeof entry === "number");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "higgsfield-values-native-e2e");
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
  process.env.OPENBOT_HIGGSFIELD_VALUES_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_HIGGSFIELD_VALUES_DISABLED;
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
    name: "strings-filter",
    run: () => strings(["a", 1, "b"]),
    native: () => higgsfieldValuesOps.higgsStringsNative(["a", 1, "b"]),
  },
  {
    name: "strings-nonarray",
    run: () => strings("x"),
    native: () => higgsfieldValuesOps.higgsStringsNative("x"),
  },
  {
    name: "numbers-filter",
    run: () => numbers([1, 0, -3, 2.5, 4]),
    native: () => higgsfieldValuesOps.higgsNumbersNative([1, 0, -3, 2.5, 4]),
  },
  {
    name: "whole-number-ok",
    run: () => wholeNumber(7),
    native: () => higgsfieldValuesOps.higgsWholeNumberNative(7),
  },
  {
    name: "whole-number-bad",
    run: () => wholeNumber("7"),
    native: () => higgsfieldValuesOps.higgsWholeNumberNative("7"),
  },
  {
    name: "range-ok",
    run: () => range(2, 5),
    native: () => higgsfieldValuesOps.higgsRangeNative(2, 5),
  },
  {
    name: "range-wide",
    run: () => range(0, 200),
    native: () => higgsfieldValuesOps.higgsRangeNative(0, 200),
  },
  {
    name: "canvas-resolution",
    run: () => canvasResolution("720k"),
    native: () => higgsfieldValuesOps.canvasResolutionNative("720k"),
  },
  {
    name: "durations-options",
    run: () => videoDurations({}, { options: [2, 4, 6] }),
    native: () => videoDurationsAllNative({}, { options: [2, 4, 6] }),
  },
  {
    name: "durations-span",
    run: () => videoDurations({}, { description: "Length (2 - 5) seconds" }),
    native: () => videoDurationsAllNative({}, { description: "Length (2 - 5) seconds" }),
  },
  {
    name: "durations-listed",
    run: () => videoDurations({ durations: [3, 7] }, undefined),
    native: () => videoDurationsAllNative({ durations: [3, 7] }, null),
  },
  {
    name: "canvas-aspects-filter",
    run: () => canvasAspects(["16:9", "bogus", "1:1"]),
    native: () =>
      (higgsfieldValuesOps.aspectsFilterNative(["16:9", "bogus", "1:1"], WORKFLOW_MEDIA_ASPECTS) ?? []).filter(
        (aspect) => new Set<string>(WORKFLOW_MEDIA_ASPECTS).has(aspect),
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
  throw new Error(`${report.failed} higgsfield-values-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
