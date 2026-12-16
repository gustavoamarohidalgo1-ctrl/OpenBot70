import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeUsageGroupNative } from "../src/backend/agent/account-usage-native";
import { takeLaunchNative } from "../src/backend/agent/acp-subagent-updates-native";
import { approvalReasonNative } from "../src/backend/agent/browser-profile-tool-native";
import { nativeLibrary } from "../src/backend/native-request";

const personalityRequestNative = nativeLibrary("agent/personality");
function cleanAgentNameNative(redacted: string, limit: number): string | undefined {
  return personalityRequestNative.decode("PersonalityCallNativeString", { op: "cleanAgentName", redacted, limit });
}

import { longestResetNative } from "../src/backend/agent/provider-account-pool-native";
import { operations as providerDiagnosticsOps } from "../src/backend/agent/provider-diagnostics-native";
import { startsBeforeNative } from "../src/backend/agent/turn-slots-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-sixteen-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(
  results,
  "starts-before-person",
  startsBeforeNative({
    leftPerson: true,
    leftCreatedAt: "2026-01-02",
    leftLane: "b",
    rightPerson: false,
    rightCreatedAt: "2026-01-01",
    rightLane: "a",
  }),
  true,
);
push(
  results,
  "starts-before-time",
  startsBeforeNative({
    leftPerson: false,
    leftCreatedAt: "2026-01-01",
    leftLane: "z",
    rightPerson: false,
    rightCreatedAt: "2026-01-02",
    rightLane: "a",
  }),
  true,
);
push(
  results,
  "approval-reason-named",
  approvalReasonNative({ kind: "named", texts: { shared: "S", own: "O", named: "N", new: "W" } }),
  "N",
);
push(
  results,
  "normalize-usage-group",
  normalizeUsageGroupNative({
    name: "group-with-a-very-long-name",
    models: ["model-one", "model-two"],
    primary: { usedPercent: 140, windowDurationMins: 300, resetsAt: 999 },
    secondary: null,
    identifierLimit: 10,
    maxGroups: 1,
  }),
  {
    name: "group-with",
    models: ["model-one"],
    primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 999 },
    secondary: null,
  },
);
push(
  results,
  "take-launch",
  takeLaunchNative(
    [
      ["call-1", { title: "first" }],
      ["call-2", { title: "second" }],
    ],
    "second",
  ),
  "call-2",
);
push(results, "take-launch-missing", takeLaunchNative([["call-1", { title: "first" }]], "nope"), null);
push(results, "clean-agent-name", cleanAgentNameNative("  Ada   <Lovelace>  ", 50), "Ada Lovelace");
push(results, "clean-agent-name-openbot", cleanAgentNameNative("OpenBot", 50), "");
push(
  results,
  "longest-reset",
  longestResetNative(
    [
      { resetsAt: 2000, windowDurationMins: 300 },
      { resetsAt: 5000, windowDurationMins: 10080 },
      { resetsAt: 900, windowDurationMins: 99999 },
    ],
    1000,
  ),
  5000,
);
push(
  results,
  "google-reset-quota",
  providerDiagnosticsOps.googleResetDelayMsNative({ quotaMs: 3600000, stampMs: null, retryMs: 5000, nowMs: 1000 }),
  3600000,
);
push(
  results,
  "google-reset-stamp",
  providerDiagnosticsOps.googleResetDelayMsNative({ quotaMs: null, stampMs: 10000, retryMs: 5000, nowMs: 1000 }),
  9000,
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
  throw new Error(`${report.failed} misc sweep sixteen case(s) differ. See ${join(outDir, "report.json")}`);
}
