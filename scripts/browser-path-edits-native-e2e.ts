import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import type { PointerPathRandoms, PointerPoint } from "../src/backend/browser-cdp-input";
import { keyedTextRunsNative, pointerPathNative } from "../src/backend/browser-snapshot-native";

const keyedTextRuns = (text: string) => Effect.runSync(keyedTextRunsNative(text));
const pointerPath = (from: PointerPoint | undefined, to: PointerPoint, randoms: PointerPathRandoms) =>
  Effect.runSync(pointerPathNative(from, to, randoms));

import { keyedTextRunsNativeCall, pointerPathNativeCall } from "../src/backend/browser-cdp-input-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-path-edits-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

process.env.OPENBOT_BROWSER_CDP_INPUT_DISABLED = "1";
const pathExpected = pointerPath({ x: 0, y: 0 }, { x: 100, y: 50 }, { angle: 0.7, length: 5, bend: 2 });
const pathNoneExpected = pointerPath(undefined, { x: 500, y: 10 }, { angle: 1.2, length: 3, bend: -1.5 });
const pathNearExpected = pointerPath({ x: 99, y: 49 }, { x: 100, y: 50 }, { angle: 0, length: 4, bend: 1 });
const pathFarExpected = pointerPath({ x: 0, y: 0 }, { x: 1000, y: 0 }, { angle: 0.3, length: 9, bend: 4 });
const runsExpected = keyedTextRuns("aB3 !x\u00e9z-");
const runsEmptyExpected = keyedTextRuns("");
delete process.env.OPENBOT_BROWSER_CDP_INPUT_DISABLED;
push(
  results,
  "pointer-path",
  parsed(
    pointerPathNativeCall({
      from: { x: 0, y: 0 },
      to: { x: 100, y: 50 },
      angle: 0.7,
      length: 5,
      bend: 2,
      maxPath: 160,
      steps: 3,
    }),
  ),
  pathExpected,
);
push(
  results,
  "pointer-path-none",
  parsed(
    pointerPathNativeCall({
      from: null,
      to: { x: 500, y: 10 },
      angle: 1.2,
      length: 3,
      bend: -1.5,
      maxPath: 160,
      steps: 3,
    }),
  ),
  pathNoneExpected,
);
push(
  results,
  "pointer-path-near",
  parsed(
    pointerPathNativeCall({
      from: { x: 99, y: 49 },
      to: { x: 100, y: 50 },
      angle: 0,
      length: 4,
      bend: 1,
      maxPath: 160,
      steps: 3,
    }),
  ),
  pathNearExpected,
);
push(
  results,
  "pointer-path-far",
  parsed(
    pointerPathNativeCall({
      from: { x: 0, y: 0 },
      to: { x: 1000, y: 0 },
      angle: 0.3,
      length: 9,
      bend: 4,
      maxPath: 160,
      steps: 3,
    }),
  ),
  pathFarExpected,
);
push(
  results,
  "keyed-runs",
  parsed(keyedTextRunsNativeCall({ text: "aB3 !x\u00e9z-", shiftModifier: 8 })),
  runsExpected,
);
push(results, "keyed-runs-empty", parsed(keyedTextRunsNativeCall({ text: "", shiftModifier: 8 })), runsEmptyExpected);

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
  throw new Error(`${report.failed} browser path case(s) differ. See ${join(outDir, "report.json")}`);
}
