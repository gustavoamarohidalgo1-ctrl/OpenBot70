import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { NativeRecord } from "../src/backend/native-protocol";
import { nativeDocument } from "../src/backend/native-request";
import type { ThreadItem } from "../src/backend/protocol";
import {
  type AccountRateLimitGroupResult,
  type AccountRateLimitResult,
  type AccountRateLimitsReadResult,
  type AccountRateLimitWindowResult,
  decodeThreadRecord,
} from "../src/backend/protocol";
import {
  decodeRateLimitCreditsNative,
  decodeRateLimitGroupsNative,
  decodeRateLimitNative,
  decodeRateLimitResetCreditsNative,
  decodeRateLimitsByIdNative,
  decodeRateLimitWindowNative,
  decodeThreadRecordNative,
  decodeTurnRecordNative,
} from "../src/backend/protocol-native";

function decodeRateLimitsById(value: unknown): AccountRateLimitsReadResult["rateLimitsByLimitId"] {
  if (value === undefined || value === null) return value;
  const native = decodeRateLimitsByIdNative(value);
  if (native === null) return null;
  if (native) {
    try {
      const parsed: AccountRateLimitsReadResult["rateLimitsByLimitId"] = JSON.parse(native);
      return parsed;
    } catch {}
  }
  throw new Error("Native operation is unavailable.");
}

function decodeRateLimitResetCredits(value: unknown): AccountRateLimitsReadResult["rateLimitResetCredits"] {
  if (value === undefined) return value;
  const native = decodeRateLimitResetCreditsNative(value);
  if (native === null) return null;
  if (native) {
    try {
      const parsed: AccountRateLimitsReadResult["rateLimitResetCredits"] = JSON.parse(native);
      return parsed;
    } catch {}
  }
  if (value === undefined) return value;
  const availableCount = isDynamicRecord(value) ? value.availableCount : undefined;
  return typeof availableCount === "number" && Number.isSafeInteger(availableCount) && availableCount >= 0
    ? { availableCount }
    : null;
}

function decodeRateLimitWindow(value: unknown): AccountRateLimitWindowResult | null | undefined {
  if (value === undefined || value === null) return value;
  const native = decodeRateLimitWindowNative(value);
  if (native === null) return null;
  if (native) {
    try {
      const parsed: AccountRateLimitWindowResult = JSON.parse(native);
      return parsed;
    } catch {}
  }
  throw new Error("Native operation is unavailable.");
}

function decodeRateLimitGroups(value: unknown): AccountRateLimitGroupResult[] | undefined {
  if (value === undefined) return value;
  const native = nativeDocument<AccountRateLimitGroupResult[]>("json", decodeRateLimitGroupsNative(value));
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function decodeRateLimitCredits(value: unknown): AccountRateLimitResult["credits"] {
  if (value === undefined) return value;
  const native = decodeRateLimitCreditsNative(value);
  if (native === null) return null;
  if (native) {
    try {
      const parsed: AccountRateLimitResult["credits"] = JSON.parse(native);
      return parsed;
    } catch {}
  }
  if (value === undefined) return value;
  if (!isDynamicRecord(value) || typeof value.hasCredits !== "boolean" || typeof value.unlimited !== "boolean")
    return null;
  return { available: value.hasCredits || value.unlimited };
}

function decodeRateLimit(value: unknown): AccountRateLimitResult | null | undefined {
  if (value === undefined || value === null) return value;
  const native = decodeRateLimitNative(value);
  if (native === null) return null;
  if (native) {
    try {
      const parsed: AccountRateLimitResult = JSON.parse(native);
      return parsed;
    } catch {}
  }
  throw new Error("Native operation is unavailable.");
}

type TurnRecord = NativeRecord<"TurnRecord", [ThreadItem]>;
function decodeTurnRecord(value: unknown): TurnRecord {
  const native = nativeDocument<TurnRecord>("json", decodeTurnRecordNative(value));
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "protocol-rate-limits-native-e2e");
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

const windowValue = { usedPercent: 42, windowDurationMins: 300, resetsAt: 1735689600 };
push(results, "window", parsed(decodeRateLimitWindowNative(windowValue)), decodeRateLimitWindow(windowValue));
push(results, "window-null", decodeRateLimitWindowNative(null), decodeRateLimitWindow(null));
push(
  results,
  "credits",
  parsed(decodeRateLimitCreditsNative({ hasCredits: true, unlimited: false })),
  decodeRateLimitCredits({ hasCredits: true, unlimited: false }),
);
push(
  results,
  "credits-invalid",
  decodeRateLimitCreditsNative({ hasCredits: "yes" }),
  decodeRateLimitCredits({ hasCredits: "yes" }),
);

const limitValue = {
  limitId: "lim-1",
  limitName: "Pro",
  normalModelSlug: "gpt-pro",
  primary: windowValue,
  secondary: null,
  credits: { hasCredits: false, unlimited: true },
};
push(results, "rate-limit", parsed(decodeRateLimitNative(limitValue)), decodeRateLimit(limitValue));

const groupsValue = [
  {
    name: "codex",
    models: ["gpt-5", "gpt-5-mini"],
    primary: windowValue,
  },
];
push(results, "groups", parsed(decodeRateLimitGroupsNative(groupsValue)), decodeRateLimitGroups(groupsValue));

push(
  results,
  "by-id",
  parsed(decodeRateLimitsByIdNative({ "lim-1": limitValue, "lim-2": null })),
  decodeRateLimitsById({ "lim-1": limitValue, "lim-2": null }),
);
push(
  results,
  "reset-credits",
  parsed(decodeRateLimitResetCreditsNative({ availableCount: 3 })),
  decodeRateLimitResetCredits({ availableCount: 3 }),
);
push(
  results,
  "reset-credits-invalid",
  decodeRateLimitResetCreditsNative({ availableCount: -1 }),
  decodeRateLimitResetCredits({ availableCount: -1 }),
);

const turnValue = {
  id: "turn-1",
  status: "completed",
  items: [
    { type: "agentMessage", id: "m1", text: "hello" },
    {
      type: "reasoning",
      summary: ["first thought", "second thought"],
      content: ["ignored"],
    },
  ],
};
push(results, "turn-record", parsed(decodeTurnRecordNative(turnValue)), decodeTurnRecord(turnValue));

const threadValue = { id: "thread-1", turns: [turnValue] };
push(results, "thread-record", parsed(decodeThreadRecordNative(threadValue)), decodeThreadRecord(threadValue));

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
  throw new Error(`${report.failed} protocol rate limit case(s) differ. See ${join(outDir, "report.json")}`);
}
