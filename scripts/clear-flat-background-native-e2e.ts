import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clearFlatBackgroundAllNative, medianAllNative } from "../src/backend/workflows/clear-flat-background-native";
import { clearFlatBackgroundDecision } from "../src/backend/workflows/flat-background";

function medianDecision(values: readonly number[]): number {
  const native = medianAllNative(values);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "clear-flat-background-native-e2e");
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
    name: "clear-flat-white",
    run: () => clearFlatBackgroundDecision(new Uint8Array(36).fill(255), 3, 3),
    native: () => clearFlatBackgroundAllNative(new Array(36).fill(255), 3, 3)?.cleared,
  },
  {
    name: "median-values",
    run: () => medianDecision([5, 1, 9, 2]),
    native: () => medianAllNative([5, 1, 9, 2]),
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
  throw new Error(
    `${report.failed} clear-flat-background-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
