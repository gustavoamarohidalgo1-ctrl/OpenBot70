import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type AccountUsageLimit, MAX_USAGE_GROUPS } from "@openbot/contracts/ipc";
import { finiteNumberOrNull, normalizeAccountUsage } from "../src/backend/agent/account-usage";
import {
  finiteNumberOrNullNative,
  limitIdPickNative,
  normalizeAccountUsageNative,
  normalizeWindowNative,
  usageWindowHasResetNative,
  usageWindowResetSinceNative,
} from "../src/backend/agent/account-usage-native";
import type { NativeRecord } from "../src/backend/native-request";
import { nativeAdapter } from "../src/backend/native-request";
import type { AccountRateLimitsReadResult } from "../src/backend/protocol";

const callNative = nativeAdapter("agent/account-usage");

function selectModelIndicesNative(fields: NativeRecord<"SelectModelIndicesInput">): number[] | undefined {
  const result = callNative({ op: "selectModelIndices", ...fields });
  if (!result || !Array.isArray(result.indices)) return undefined;
  const indices: number[] = [];
  for (const entry of result.indices) {
    if (typeof entry !== "number" || !Number.isInteger(entry) || entry < 0 || entry > fields.entries.length) {
      return undefined;
    }
    indices.push(entry);
  }
  return indices;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "account-usage-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

interface UsageCase {
  readonly name: string;
  readonly rateLimits: AccountRateLimitsReadResult | null;
  readonly model?: string;
  readonly nativeExpected: boolean;
}

const manyGroups = Array.from({ length: MAX_USAGE_GROUPS + 2 }, (_, index) => ({
  name: `group-${index}`,
  models: [`model-${index}`],
  primary: { usedPercent: 10, windowDurationMins: 60, resetsAt: 999 },
  secondary: null,
}));

const usageCases: UsageCase[] = [
  { name: "null-input", rateLimits: null, nativeExpected: true },
  { name: "empty-input", rateLimits: {}, nativeExpected: true },
  {
    name: "fallback-only",
    rateLimits: {
      rateLimits: {
        limitId: "codex",
        primary: { usedPercent: 10, windowDurationMins: 60, resetsAt: 123 },
        credits: { available: true },
      },
    },
    nativeExpected: true,
  },
  {
    name: "by-id-entries",
    rateLimits: {
      rateLimitsByLimitId: {
        zeta: { limitId: "zeta", primary: { usedPercent: 20, windowDurationMins: null, resetsAt: null } },
        alpha: { primary: null, secondary: { usedPercent: 30, windowDurationMins: 1440, resetsAt: 456 } },
      },
    },
    nativeExpected: true,
  },
  {
    name: "model-specific-by-name",
    rateLimits: {
      rateLimitsByLimitId: {
        codex: {
          limitId: "codex",
          limitName: "GPT-5",
          primary: { usedPercent: 10, windowDurationMins: 60, resetsAt: 1 },
        },
        other: { limitId: "other", primary: { usedPercent: 20, windowDurationMins: 60, resetsAt: 2 } },
      },
    },
    model: " gpt-5 ",
    nativeExpected: true,
  },
  {
    name: "model-specific-by-slug",
    rateLimits: {
      rateLimitsByLimitId: {
        codex: {
          limitId: "codex",
          normalModelSlug: "Gpt-5-Mini",
          primary: { usedPercent: 10, windowDurationMins: 60, resetsAt: 1 },
        },
      },
    },
    model: "gpt-5-mini",
    nativeExpected: true,
  },
  {
    name: "model-no-match-with-fallback",
    rateLimits: {
      rateLimits: { limitId: "codex", primary: { usedPercent: 33, windowDurationMins: 60, resetsAt: 3 } },
      rateLimitsByLimitId: {
        other: { limitId: "other", primary: { usedPercent: 44, windowDurationMins: 60, resetsAt: 4 } },
      },
    },
    model: "unknown-model",
    nativeExpected: true,
  },
  {
    name: "model-no-match-codex-filter",
    rateLimits: {
      rateLimitsByLimitId: {
        other: { limitId: "other", primary: { usedPercent: 44, windowDurationMins: 60, resetsAt: 4 } },
        codex: { limitId: "codex", primary: { usedPercent: 55, windowDurationMins: 60, resetsAt: 5 } },
      },
    },
    model: "unknown-model",
    nativeExpected: true,
  },
  {
    name: "clamping-and-invalid",
    rateLimits: {
      rateLimits: {
        limitId: "codex",
        primary: { usedPercent: 150, windowDurationMins: Number.NaN, resetsAt: Number.POSITIVE_INFINITY },
        secondary: { usedPercent: -5, windowDurationMins: 60, resetsAt: 7 },
      },
    },
    nativeExpected: true,
  },
  {
    name: "credits-null-present",
    rateLimits: {
      rateLimits: {
        limitId: "codex",
        primary: { usedPercent: 10, windowDurationMins: 60, resetsAt: 1 },
        credits: null,
      },
    },
    nativeExpected: true,
  },
  {
    name: "groups-attached",
    rateLimits: {
      rateLimits: { limitId: "codex", primary: { usedPercent: 10, windowDurationMins: 60, resetsAt: 1 } },
      groups: manyGroups,
      sharedQuotaWith: "claude",
      tertiary: { usedPercent: 70, windowDurationMins: 10080, resetsAt: 9999 },
    },
    nativeExpected: true,
  },
  {
    name: "groups-not-attached-two-limits",
    rateLimits: {
      rateLimitsByLimitId: {
        a: { limitId: "a", primary: { usedPercent: 10, windowDurationMins: 60, resetsAt: 1 } },
        b: { limitId: "b", primary: { usedPercent: 20, windowDurationMins: 60, resetsAt: 2 } },
      },
      groups: manyGroups,
      sharedQuotaWith: "claude",
      tertiary: { usedPercent: 70, windowDurationMins: 10080, resetsAt: 9999 },
    },
    nativeExpected: true,
  },
  {
    name: "group-name-sliced",
    rateLimits: {
      rateLimits: { limitId: "codex", primary: { usedPercent: 10, windowDurationMins: 60, resetsAt: 1 } },
      groups: [
        {
          name: "g".repeat(200),
          models: ["m".repeat(200)],
          primary: { usedPercent: 5, windowDurationMins: 60, resetsAt: 9 },
          secondary: null,
        },
      ],
    },
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    rateLimits: {
      rateLimits: {
        limitId: "codex",
        limitName: "café",
        primary: { usedPercent: 10, windowDurationMins: 60, resetsAt: 1 },
      },
    },
    model: "café",
    nativeExpected: false,
  },
];

for (const entry of usageCases) {
  process.env.OPENBOT_ACCOUNT_USAGE_DISABLED = "1";
  const expected = normalizeAccountUsage(entry.rateLimits, entry.model);
  delete process.env.OPENBOT_ACCOUNT_USAGE_DISABLED;
  const native = normalizeAccountUsageNative(entry.rateLimits, entry.model);
  record(
    `usage:${entry.name}`,
    same(normalizeAccountUsage(entry.rateLimits, entry.model), expected) &&
      (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

const NOW = 1_700_000_000;
function limitWith(resetsAt: number | null, groupResetsAt?: number): AccountUsageLimit {
  return {
    id: "codex",
    primary: { usedPercent: 10, windowDurationMins: 60, resetsAt },
    secondary: null,
    ...(groupResetsAt === undefined
      ? {}
      : {
          groups: [
            {
              name: "g",
              models: [],
              primary: { usedPercent: 5, windowDurationMins: 60, resetsAt: groupResetsAt },
              secondary: null,
            },
          ],
        }),
  };
}

interface ResetCase {
  readonly name: string;
  readonly limit: AccountUsageLimit;
  readonly sinceSeconds: number;
}

const resetCases: ResetCase[] = [
  { name: "past-reset-has", limit: limitWith(NOW - 100), sinceSeconds: NOW - 1000 },
  { name: "future-reset-no-has", limit: limitWith(NOW + 100), sinceSeconds: NOW - 1000 },
  { name: "exact-now-has", limit: limitWith(NOW), sinceSeconds: NOW - 1000 },
  { name: "exact-since-not-since", limit: limitWith(NOW - 500), sinceSeconds: NOW - 500 },
  { name: "after-since", limit: limitWith(NOW - 400), sinceSeconds: NOW - 500 },
  { name: "group-window-reset", limit: limitWith(NOW + 5000, NOW - 10), sinceSeconds: NOW - 1000 },
  { name: "null-resets", limit: limitWith(null), sinceSeconds: NOW - 1000 },
];

for (const entry of resetCases) {
  const nativeHas = usageWindowHasResetNative(entry.limit, NOW);
  const nativeSince = usageWindowResetSinceNative(entry.limit, NOW, entry.sinceSeconds);
  const expectedHas = (() => {
    const windows = [
      entry.limit.primary,
      entry.limit.secondary,
      entry.limit.tertiary,
      ...(entry.limit.groups ?? []).flatMap((g) => [g.primary, g.secondary]),
    ];
    return windows.some((w) => w?.resetsAt != null && w.resetsAt <= NOW);
  })();
  const expectedSince = (() => {
    const windows = [
      entry.limit.primary,
      entry.limit.secondary,
      entry.limit.tertiary,
      ...(entry.limit.groups ?? []).flatMap((g) => [g.primary, g.secondary]),
    ];
    return windows.some((w) => w?.resetsAt != null && w.resetsAt > entry.sinceSeconds && w.resetsAt <= NOW);
  })();
  record(`reset:${entry.name}`, nativeHas === expectedHas && nativeSince === expectedSince, nativeHas !== undefined);
}

const finiteCases: Array<{ name: string; value: unknown }> = [
  { name: "integer", value: 5 },
  { name: "fraction", value: 2.5 },
  { name: "negative", value: -3 },
  { name: "zero", value: 0 },
  { name: "nan", value: Number.NaN },
  { name: "infinity", value: Number.POSITIVE_INFINITY },
  { name: "string", value: "5" },
  { name: "null-value", value: null },
  { name: "object-value", value: {} },
  { name: "undefined-value", value: undefined },
];

for (const entry of finiteCases) {
  process.env.OPENBOT_ACCOUNT_USAGE_DISABLED = "1";
  const expected = finiteNumberOrNull(entry.value);
  delete process.env.OPENBOT_ACCOUNT_USAGE_DISABLED;
  const native = finiteNumberOrNullNative(entry.value);
  record(
    `finite:${entry.name}`,
    finiteNumberOrNull(entry.value) === expected && native === expected,
    native !== undefined,
  );
}

results.push({
  name: "select-and-normalize-window",
  pass:
    JSON.stringify(
      selectModelIndicesNative({
        entries: [
          { nameMatches: false, slugMatches: true, isCodex: false },
          { nameMatches: false, slugMatches: false, isCodex: true },
        ],
        fallbackIndex: 2,
      }),
    ) === "[0]" &&
    JSON.stringify(
      selectModelIndicesNative({
        entries: [{ nameMatches: false, slugMatches: false, isCodex: true }],
        fallbackIndex: 1,
      }),
    ) === "[1]" &&
    JSON.stringify(normalizeWindowNative({ usedPercent: 140, windowDurationMins: 300, resetsAt: null })) ===
      '{"usedPercent":100,"windowDurationMins":300,"resetsAt":null}' &&
    normalizeWindowNative({ usedPercent: null, windowDurationMins: 300, resetsAt: 5 }) === null &&
    limitIdPickNative(null, "entry-1") === "entry-1" &&
    limitIdPickNative("lim-1", "entry-1") === "lim-1",
  nativeUsed: true,
});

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
  throw new Error(`${report.failed} account usage case(s) differ. See ${join(outDir, "report.json")}`);
}
