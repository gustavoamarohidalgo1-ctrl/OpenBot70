import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasCurrentImageNative, imageAgeMsNative } from "../src/backend/browser-current-image-native";

const CURRENT_IMAGE_MS = 15_000;
function hasCurrentImageDecision(
  hasImage: boolean,
  operationMatches: boolean,
  ageMs: number,
  loading: boolean,
  urlMatches: boolean,
): boolean {
  const native = hasCurrentImageNative(hasImage, operationMatches, ageMs, loading, urlMatches);
  if (native !== undefined) return native;
  return hasImage && operationMatches && ageMs < CURRENT_IMAGE_MS && !loading && urlMatches;
}
function imageAgeMs(taken: number, nowMs: number): number {
  const native = imageAgeMsNative(taken, nowMs);

  if (native !== undefined) return native;
  return nowMs - taken;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-current-image-native-e2e");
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
  process.env.OPENBOT_BROWSER_CURRENT_IMAGE_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_BROWSER_CURRENT_IMAGE_DISABLED;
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
    name: "current-image",
    run: () => hasCurrentImageDecision(true, true, 100, false, true),
    native: () => hasCurrentImageNative(true, true, 100, false, true),
  },
  {
    name: "stale-image",
    run: () => hasCurrentImageDecision(true, true, 20_000, false, true),
    native: () => hasCurrentImageNative(true, true, 20_000, false, true),
  },
  {
    name: "no-image",
    run: () => hasCurrentImageDecision(false, false, 0, false, false),
    native: () => hasCurrentImageNative(false, false, 0, false, false),
  },
  {
    name: "image-age",
    run: () => imageAgeMs(1000, 2500),
    native: () => imageAgeMsNative(1000, 2500),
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
    `${report.failed} browser-current-image-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
