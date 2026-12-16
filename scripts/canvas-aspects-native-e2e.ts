import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkflowMediaAspect } from "@openbot/contracts/ipc";
import { WORKFLOW_MEDIA_ASPECTS } from "@openbot/contracts/ipc";
import { nativeAdapter } from "../src/backend/native-request";

const { canvasAspectsNative } = nativeAdapter("canvas-aspects").api;

import * as nativeValues from "../src/backend/workflows/higgsfield-values-native";

const strings = (value: unknown): string[] => {
  const native = nativeValues.operations.higgsStringsNative(value);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
};

function canvasAspects(value: unknown): WorkflowMediaAspect[] {
  const values = strings(value);
  const native =
    canvasAspectsNative(values, WORKFLOW_MEDIA_ASPECTS) ??
    nativeValues.operations.aspectsFilterNative(values, WORKFLOW_MEDIA_ASPECTS);
  if (native) {
    const parsed: WorkflowMediaAspect[] = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "canvas-aspects-native-e2e");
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
  process.env.OPENBOT_CANVAS_ASPECTS_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_CANVAS_ASPECTS_DISABLED;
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
    name: "listed-aspects",
    run: () => canvasAspects(["16:9", "1:1"]),
    native: () => canvasAspectsNative(["16:9", "1:1"], WORKFLOW_MEDIA_ASPECTS),
  },
  {
    name: "unknown-aspect",
    run: () => canvasAspects(["bogus", "4:3"]),
    native: () => canvasAspectsNative(["bogus", "4:3"], WORKFLOW_MEDIA_ASPECTS),
  },
  {
    name: "empty-list",
    run: () => canvasAspects([]),
    native: () => canvasAspectsNative([], WORKFLOW_MEDIA_ASPECTS),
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
  throw new Error(`${report.failed} canvas-aspects-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
