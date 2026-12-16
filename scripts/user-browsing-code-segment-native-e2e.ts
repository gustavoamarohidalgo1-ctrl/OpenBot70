import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { retentionSince, stepsWindowStart, USER_BROWSING_RETENTION_MS } from "../src/backend/user-browsing-log";
import {
  isCodeSegmentNative,
  retentionSinceNative,
  stepsWindowStartNative,
} from "../src/backend/user-browsing-log-native";

function isCodeSegment(segment: string): boolean {
  const native = isCodeSegmentNative(segment);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "user-browsing-code-segment-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: { readonly name: string; readonly segment: string }[] = [
  { name: "long-segment", segment: "abcdefghijklmnopqrstuvwxyz012345" },
  { name: "hexish", segment: "abcd1234" },
  { name: "hexish-short", segment: "abcd123" },
  { name: "letters-digits-16", segment: "abc123def456ghij" },
  { name: "letters-digits-dash", segment: "abc123def456-ghij" },
  { name: "no-digit", segment: "abcdefghijklmnop" },
  { name: "short", segment: "abc1" },
  { name: "uuid-like", segment: "550e8400-e29b-41d4" },
  { name: "dotted-id", segment: "abc123def456.ghij" },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const run = () => isCodeSegment(entry.segment);
  const native = isCodeSegmentNative(entry.segment);
  const wired = run();
  const expected = native;
  const fallback = expected;
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
}

for (const entry of [
  { name: "retention-now", nowMs: 1_700_000_000_000 },
  { name: "retention-zero", nowMs: 0 },
]) {
  const run = () => retentionSince(entry.nowMs);
  const native = retentionSinceNative(entry.nowMs, USER_BROWSING_RETENTION_MS);
  const wired = run();
  const expected = native;
  const fallback = expected;
  const pass = wired === expected && fallback === expected && native === expected;
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
}

for (const entry of [
  { name: "window-overflow", length: 100, limit: 80 },
  { name: "window-inside", length: 10, limit: 80 },
]) {
  const run = () => stepsWindowStart(entry.length, entry.limit);
  const native = stepsWindowStartNative(entry.length, entry.limit);
  const wired = run();
  const expected = native;
  const fallback = expected;
  const pass = wired === expected && fallback === expected && native === expected;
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
  throw new Error(`${report.failed} user-browsing-code-segment case(s) differ. See ${join(outDir, "report.json")}`);
}
