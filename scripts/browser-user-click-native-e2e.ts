import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clickTargetDecision } from "../src/backend/browser-user-click";
import {
  clickFrameGlobalNative,
  clickTargetDecisionNative,
  depthExceededNative,
  framePointNative,
  roundPointNative,
} from "../src/backend/browser-user-click-native";

function framePoint(x: number, y: number, frameLeft: number, frameTop: number): { x: number; y: number } {
  const native = framePointNative(x, y, frameLeft, frameTop);
  if (native !== undefined) return native;
  return { x: x - frameLeft, y: y - frameTop };
}

function roundPoint(x: number, y: number): { x: number; y: number } {
  const native = roundPointNative(x, y);
  if (native !== undefined) return native;
  return { x: Math.round(x), y: Math.round(y) };
}

const MAX_CLICK_FRAME_DEPTH = 8;

function depthExceeded(depth: number): boolean {
  return depthExceededNative(depth) ?? depth > MAX_CLICK_FRAME_DEPTH;
}

function clickFrameGlobal(): string {
  return clickFrameGlobalNative() ?? "__openbotClickFrame";
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-user-click-native-e2e");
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
  process.env.OPENBOT_BROWSER_USER_CLICK_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_BROWSER_USER_CLICK_DISABLED;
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
    name: "target-role-name",
    run: () => clickTargetDecision({ role: "button", name: "OK" }),
    native: () => clickTargetDecisionNative({ role: "button", name: "OK" }),
  },
  {
    name: "target-role-only",
    run: () => clickTargetDecision({ role: "button" }),
    native: () => clickTargetDecisionNative({ role: "button" }),
  },
  {
    name: "target-empty-role",
    run: () => clickTargetDecision({ role: "", name: "x" }),
    native: () => clickTargetDecisionNative({ role: "", name: "x" }),
  },
  {
    name: "target-bad-role",
    run: () => clickTargetDecision({ role: 3, name: "x" }),
    native: () => clickTargetDecisionNative({ role: 3, name: "x" }),
  },
  {
    name: "frame-point",
    run: () => clickTargetDecision({ frameLeft: 1.5, frameTop: 2 }),
    native: () => clickTargetDecisionNative({ frameLeft: 1.5, frameTop: 2 }),
  },
  {
    name: "frame-partial",
    run: () => clickTargetDecision({ frameLeft: 1 }),
    native: () => clickTargetDecisionNative({ frameLeft: 1 }),
  },
  {
    name: "text-value",
    run: () => clickTargetDecision("text"),
    native: () => clickTargetDecisionNative("text"),
  },
  {
    name: "null-value",
    run: () => clickTargetDecision(null),
    native: () => clickTargetDecisionNative(null),
  },
  {
    name: "frame-point",
    run: () => framePoint(100, 50, 30.5, 10),
    native: () => framePointNative(100, 50, 30.5, 10),
  },
  {
    name: "frame-point-negative",
    run: () => framePoint(5, 5, 30, 30),
    native: () => framePointNative(5, 5, 30, 30),
  },
  {
    name: "round-half-up",
    run: () => roundPoint(2.5, 3.4),
    native: () => roundPointNative(2.5, 3.4),
  },
  {
    name: "round-negative",
    run: () => roundPoint(-1.5, -2.6),
    native: () => roundPointNative(-1.5, -2.6),
  },
  {
    name: "depth-inside",
    run: () => depthExceeded(8),
    native: () => depthExceededNative(8),
  },
  {
    name: "depth-beyond",
    run: () => depthExceeded(9),
    native: () => depthExceededNative(9),
  },
  {
    name: "frame-global",
    run: () => clickFrameGlobal(),
    native: () => clickFrameGlobalNative(),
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
  throw new Error(`${report.failed} browser-user-click-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
