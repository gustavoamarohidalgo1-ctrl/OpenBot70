import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  missingUsageCountNative,
  rangeOffsetsNative,
  recordCostPickNative,
} from "../src/backend/database/usage-report-helpers-native";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("database/usage-report-helpers", () =>
  resolve(import.meta.dirname, "../native/target/release"),
);

function dateSlotNative(timeMs: number, stepMs: number): number | undefined {
  if (!Number.isFinite(timeMs) || !Number.isFinite(stepMs) || stepMs === 0) return undefined;
  return callNative.select("finite", { op: "dateSlot", timeMs, stepMs });
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/usage-report-helpers-native-e2e");

function libraryFile():
  | "openbot_usage_report_helpers.dll"
  | "libopenbot_usage_report_helpers.dylib"
  | "libopenbot_usage_report_helpers.so" {
  if (process.platform === "win32") return "openbot_usage_report_helpers.dll";
  if (process.platform === "darwin") return "libopenbot_usage_report_helpers.dylib";
  return "libopenbot_usage_report_helpers.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function check(name: string, run: () => void): void {
  let pass = true;
  try {
    run();
  } catch {
    pass = false;
  }
  results.push({ name, pass });
}

function directChecks(): void {
  check("date-slot-and-range", () => {
    assert.strictEqual(dateSlotNative(900000, 900000), 1);
    assert.strictEqual(dateSlotNative(-1, 900000), -1);
    assert.strictEqual(dateSlotNative(899999, 900000), 0);
    assert.deepStrictEqual(rangeOffsetsNative(86400000, 172800000), {
      rangeStartMs: 0,
      rangeEndMs: 345600000,
    });
  });
  check("missing-and-cost", () => {
    assert.strictEqual(missingUsageCountNative(["t1", "t2", "t3"], ["t2"]), 2);
    assert.strictEqual(missingUsageCountNative([], []), 0);
    assert.strictEqual(recordCostPickNative(1.5, 9), 1.5);
    assert.strictEqual(recordCostPickNative(null, 9), 9);
    assert.strictEqual(recordCostPickNative(null, null), null);
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_USAGE_REPORT_HELPERS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `usage report helpers library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_USAGE_REPORT_HELPERS_DISABLED = "1";
  const disabledUndefined =
    dateSlotNative(1, 900000) === undefined &&
    missingUsageCountNative([], []) === undefined &&
    recordCostPickNative(1, null) === undefined &&
    rangeOffsetsNative(0, 0) === undefined;
  delete process.env.OPENBOT_USAGE_REPORT_HELPERS_DISABLED;
  results.push({ name: "direct-disabled-undefined", pass: disabledUndefined });

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
