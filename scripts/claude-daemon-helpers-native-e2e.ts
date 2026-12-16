import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultProviderModel } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { isStateToolResult, toSignal } from "../src/backend/claude-daemon-client";
import { operations as claudeHelpersOps, toSignalNative } from "../src/backend/claude-helpers-native";
import type { AccountRateLimitsReadResult } from "../src/backend/protocol";

const CLAUDE_STATE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
type StateUsageWindow = DynamicRecord;
function parseStateAuthStatus(stdout: unknown): DynamicRecord | null {
  const native = claudeHelpersOps.parseStateAuthStatusNative.document<DynamicRecord>("object", stdout);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function normalizeStateEffort(effort: string | undefined): string | undefined {
  const native = claudeHelpersOps.normalizeStateEffortNative(effort, CLAUDE_STATE_EFFORTS);
  if (native === null) return undefined;
  if (native !== undefined) return native;
  return "";
}
function normalizeStateModel(model: string): string {
  const native = claudeHelpersOps.normalizeStateModelNative(model, defaultProviderModel("claude"));
  if (native !== undefined) return native;
  return "";
}
function isStateUuid(value: string): boolean {
  const native = claudeHelpersOps.isStateUuidNative(value);
  if (native !== undefined) return native;
  return false;
}
function stateRateLimits(value: unknown, model: string | null): AccountRateLimitsReadResult {
  const native = claudeHelpersOps.stateRateLimitsNative.document<AccountRateLimitsReadResult>("object", {
    value,
    model,
    nowSeconds: Date.now() / 1_000,
  });

  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function stateUsageWindow(value: unknown, windowDurationMins: number): StateUsageWindow | null {
  const native = claudeHelpersOps.stateUsageWindowNative.document<NonNullable<StateUsageWindow>>(
    "object",
    value,
    windowDurationMins,
  );
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-daemon-helpers-native-e2e");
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
const efforts = ["low", "medium", "high", "xhigh", "max"];

push(results, "to-signal", toSignalNative("SIGTERM"), toSignal("SIGTERM"));
push(results, "to-signal-null", toSignalNative("BOGUS"), toSignal("BOGUS"));
push(
  results,
  "is-state-uuid",
  claudeHelpersOps.isStateUuidNative("123e4567-e89b-42d3-a456-426614174000"),
  isStateUuid("123e4567-e89b-42d3-a456-426614174000"),
);
push(
  results,
  "is-state-uuid-bad",
  claudeHelpersOps.isStateUuidNative("123e4567-e89b-92d3-a456-426614174000"),
  isStateUuid("123e4567-e89b-92d3-a456-426614174000"),
);
push(
  results,
  "normalize-model",
  claudeHelpersOps.normalizeStateModelNative("gpt-x", defaultProviderModel("claude")),
  normalizeStateModel("gpt-x"),
);
push(
  results,
  "normalize-model-keep",
  claudeHelpersOps.normalizeStateModelNative("claude-opus", "claude-sonnet"),
  normalizeStateModel("claude-opus"),
);
push(
  results,
  "normalize-effort",
  claudeHelpersOps.normalizeStateEffortNative("huge", efforts),
  normalizeStateEffort("huge"),
);
push(
  results,
  "normalize-effort-none",
  claudeHelpersOps.normalizeStateEffortNative(undefined, efforts),
  normalizeStateEffort(undefined) ?? null,
);

const authStdout = JSON.stringify({ loggedIn: true, email: "a@example.com" });
push(
  results,
  "parse-auth-status",
  parsed(claudeHelpersOps.parseStateAuthStatusNative(authStdout)),
  parseStateAuthStatus(authStdout),
);
push(
  results,
  "parse-auth-status-null",
  claudeHelpersOps.parseStateAuthStatusNative("not json"),
  parseStateAuthStatus("not json"),
);

const windowValue = { utilization: 42.5, resets_at: "2999-01-01T00:00:00Z" };
push(
  results,
  "state-usage-window",
  parsed(claudeHelpersOps.stateUsageWindowNative(windowValue, 300)),
  stateUsageWindow(windowValue, 300),
);

const rateValue = {
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 10, resets_at: "2999-01-01T00:00:00Z" },
    seven_day_sonnet: { percent: 20, resets_at: "2999-06-01T00:00:00Z" },
    seven_day: { percent: 30, resets_at: "2999-06-01T00:00:00Z" },
  },
};
const nowSeconds = Date.parse("2026-01-01T00:00:00Z") / 1000;
push(
  results,
  "state-rate-limits",
  parsed(claudeHelpersOps.stateRateLimitsNative({ value: rateValue, model: "claude-sonnet-4", nowSeconds })),
  stateRateLimits(rateValue, "claude-sonnet-4"),
);

const toolResult = {
  success: true,
  contentItems: [
    { type: "inputText", text: "done" },
    { type: "inputImage", imageUrl: "https://example.com/x.png" },
  ],
};
push(
  results,
  "is-state-tool-result",
  claudeHelpersOps.isStateToolResultNative(toolResult),
  isStateToolResult(toolResult),
);
push(
  results,
  "is-state-tool-result-bad",
  claudeHelpersOps.isStateToolResultNative({ success: true, contentItems: [{ type: "inputText" }] }),
  isStateToolResult({ success: true, contentItems: [{ type: "inputText" }] }),
);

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
  throw new Error(`${report.failed} claude daemon helper case(s) differ. See ${join(outDir, "report.json")}`);
}
