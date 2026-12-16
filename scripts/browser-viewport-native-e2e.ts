import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nativeAdapter } from "../src/backend/native-request";

const operations = nativeAdapter("browser-viewport").exports;
const browserViewportOps = operations;

import { isString } from "@openbot/contracts/runtime-values";
export function isAgentSessionKey(value: unknown): value is string {
  if (!isString(value)) return false;
  return browserViewportOps.isAgentSessionKeyNative(value) ?? /^[0-9a-f]{32}$/.test(value);
}

export function viewportArea(width: number, height: number): number {
  return browserViewportOps.viewportAreaNative(width, height) ?? width * height;
}

export function budgetExceeded(pixels: number, limit: number): boolean {
  return browserViewportOps.budgetExceededNative(pixels, limit) ?? pixels > limit;
}

function isSafeViewportSize(width: number, height: number, deviceScaleFactor: number): boolean {
  const decided = browserViewportOps.isSafeViewportNative(width, height, deviceScaleFactor);
  if (decided !== undefined) return decided;
  throw new Error("Native operation is unavailable.");
}

function presetDimensionsDecision(
  preset: "fill" | "desktop" | "tablet" | "mobile" | "custom" | undefined,
): { width: number; height: number; scale: number } | null {
  const native = browserViewportOps.presetDimensionsAllNative(preset ?? null);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function physicalViewportPixels(width: number, height: number, deviceScaleFactor: number): number {
  const native = browserViewportOps.physicalPixelsNative(width, height, deviceScaleFactor);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-viewport-native-e2e");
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
  process.env.OPENBOT_BROWSER_VIEWPORT_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_BROWSER_VIEWPORT_DISABLED;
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
    name: "viewport-small",
    run: () => isSafeViewportSize(1200, 800, 1),
    native: () => browserViewportOps.isSafeViewportNative(1200, 800, 1),
  },
  {
    name: "physical-pixels",
    run: () => physicalViewportPixels(100, 50, 2),
    native: () => browserViewportOps.physicalPixelsNative(100, 50, 2),
  },
  {
    name: "budget-exceeded",
    run: () => budgetExceeded(9000000, 8388608),
    native: () => browserViewportOps.budgetExceededNative(9000000, 8388608),
  },
  {
    name: "viewport-area",
    run: () => viewportArea(1200, 800),
    native: () => browserViewportOps.viewportAreaNative(1200, 800),
  },
  {
    name: "preset-tablet",
    run: () => presetDimensionsDecision("tablet"),
    native: () => browserViewportOps.presetDimensionsAllNative("tablet"),
  },
  {
    name: "preset-fill-null",
    run: () => presetDimensionsDecision("fill"),
    native: () => browserViewportOps.presetDimensionsAllNative("fill"),
  },
  {
    name: "viewport-huge",
    run: () => isSafeViewportSize(8000, 8000, 2),
    native: () => browserViewportOps.isSafeViewportNative(8000, 8000, 2),
  },
  {
    name: "session-key-good",
    run: () => isAgentSessionKey("0123456789abcdef0123456789abcdef"),
    native: () => browserViewportOps.isAgentSessionKeyNative("0123456789abcdef0123456789abcdef"),
  },
  {
    name: "session-key-bad",
    run: () => isAgentSessionKey("xyz"),
    native: () => browserViewportOps.isAgentSessionKeyNative("xyz"),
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
  throw new Error(`${report.failed} browser-viewport-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
