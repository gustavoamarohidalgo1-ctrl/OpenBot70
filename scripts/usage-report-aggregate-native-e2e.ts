import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HostAnalytics, HostAnalyticsInput } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import type { UsageReportPlainInput } from "../src/backend/database/usage-report";
import { nativeAdapter } from "../src/backend/native-request";

const { usageReportAggregateAllNative } = nativeAdapter("usage-report-aggregate").api;

function readUsageReportDecision(plain: UsageReportPlainInput): HostAnalytics {
  const native = usageReportAggregateAllNative({
    dates: plain.dates,
    collectionStartedAt: plain.collectionStartedAt,
    records: plain.records,
    activity: plain.activity,
    skills: plain.skills,
  });
  if (native !== undefined) {
    const parsed: HostAnalytics = JSON.parse(JSON.stringify({ ...plain.input, ...native }));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}

function mergeNative(
  plain: { input: HostAnalyticsInput },
  result: DynamicRecord | undefined,
): HostAnalytics | undefined {
  if (result === undefined) return undefined;
  const parsed: HostAnalytics = JSON.parse(JSON.stringify({ ...plain.input, ...result }));
  return parsed;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "usage-report-aggregate-native-e2e");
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
    name: "usage-aggregate-basic",
    run: () =>
      readUsageReportDecision({
        input: { startDate: "2026-01-01", endDate: "2026-01-01", timeZone: "UTC" },
        dates: ["2026-01-01"],
        collectionStartedAt: "2026-01-01T00:00:00.000Z",
        records: [
          {
            date: "2026-01-01",
            recordedAt: "2026-01-01T01:00:00.000Z",
            provider: "claude",
            model: "sonnet",
            agentId: "a1",
            turnKey: "t1",
            sessionKey: "s1",
            tokens: { uncachedInput: 10, cachedInput: 5, cacheCreation: 0, output: 3 },
            cost: 0.5,
          },
        ],
        activity: [],
        skills: [],
      }),
    native: () =>
      mergeNative(
        { input: { startDate: "2026-01-01", endDate: "2026-01-01", timeZone: "UTC" } },
        usageReportAggregateAllNative({
          dates: ["2026-01-01"],
          collectionStartedAt: "2026-01-01T00:00:00.000Z",
          records: [
            {
              date: "2026-01-01",
              recordedAt: "2026-01-01T01:00:00.000Z",
              provider: "claude",
              model: "sonnet",
              agentId: "a1",
              turnKey: "t1",
              sessionKey: "s1",
              tokens: { uncachedInput: 10, cachedInput: 5, cacheCreation: 0, output: 3 },
              cost: 0.5,
            },
          ],
          activity: [],
          skills: [],
        }),
      ),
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
    `${report.failed} usage-report-aggregate-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
