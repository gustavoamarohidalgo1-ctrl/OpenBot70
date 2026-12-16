import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { type CauseCode, classifyFailure } from "@openbot/telemetry";
import { isSpentBalanceDiagnostic } from "../src/backend/agent/provider-diagnostics";
import * as workflowNative from "../src/backend/agent/workflow-generation-error-native";
import {
  providerRefusalNative,
  workflowProviderErrorNative,
} from "../src/backend/agent/workflow-generation-error-native";
import { type NativeRecord, nativeLibrary } from "../src/backend/native-request";

const callNative = nativeLibrary("agent/provider-refusal-kind");

function providerRefusalKindNative(input: NativeRecord<"ProviderRefusalKindInput">): string | null | undefined {
  const result = callNative({ op: "providerRefusalKindAll", ...input });
  if (result === undefined) return undefined;
  if (result.value === null) return null;
  if (!isDynamicRecord(result.value) || typeof result.value.code !== "string") return undefined;
  return result.value.code;
}

function workflowProviderError(failure: Error | null, provider: string, reason: string): string {
  void provider;
  return failure ? failure.message : reason;
}
function refusalFor(failure: Error | null, reason: string | null, useWorkflow: boolean): string | null {
  const said = failure?.cause instanceof Error ? failure.cause : null;
  const found: CauseCode = said ? classifyFailure(said) : "unknown";
  const fields = {
    hasCause: said !== null,
    found,
    spentBalance: said ? isSpentBalanceDiagnostic(said.message) : false,
    hasReason: Boolean(reason),
  };
  const decision = useWorkflow ? providerRefusalNative(fields) : undefined;
  const code = decision ?? providerRefusalKindNative(fields);
  if (code === "none" || !said) return null;
  const text = workflowNative.workflowErrorText(code, reason ?? "");
  if (text !== undefined) return text;
  throw new Error("Native operation is unavailable.");
}

function providerRefusal(failure: Error | null, reason: string | null): string | null {
  return refusalFor(failure, reason, true);
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "workflow-provider-refusal-native-e2e");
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

process.env.OPENBOT_WORKFLOW_ERRORS_DISABLED = "1";
const providerErrorNull = workflowProviderError(null, "claude", "Timed out");
const refusalNull = providerRefusal(null, null);
delete process.env.OPENBOT_WORKFLOW_ERRORS_DISABLED;

push(results, "provider-error-null", workflowProviderError(null, "claude", "Timed out"), providerErrorNull);
push(results, "provider-error-kind-auth", workflowProviderErrorNative("authentication"), "signInExpired");
push(results, "provider-error-kind-busy", workflowProviderErrorNative("rate_limit"), "providerBusy");
push(results, "provider-error-kind-network", workflowProviderErrorNative("network"), "providerOffline");
push(results, "provider-error-kind-timeout", workflowProviderErrorNative("timeout"), "timedOut");
push(results, "provider-error-kind-none", workflowProviderErrorNative("cancelled"), "none");

push(results, "refusal-null", providerRefusal(null, null), refusalNull);
push(
  results,
  "refusal-billing",
  providerRefusalNative({ hasCause: true, found: "billing", spentBalance: false, hasReason: false }),
  "billing",
);
push(
  results,
  "refusal-usage-spent",
  providerRefusalNative({ hasCause: true, found: "usage_limit", spentBalance: true, hasReason: false }),
  "billing",
);
push(
  results,
  "refusal-usage",
  providerRefusalNative({ hasCause: true, found: "usage_limit", spentBalance: false, hasReason: false }),
  "usageLimit",
);
push(
  results,
  "refusal-permission-reason",
  providerRefusalNative({ hasCause: true, found: "permission", spentBalance: false, hasReason: true }),
  "refusedReason",
);
push(
  results,
  "refusal-permission",
  providerRefusalNative({ hasCause: true, found: "permission", spentBalance: false, hasReason: false }),
  "refused",
);
push(
  results,
  "refusal-blocked",
  providerRefusalNative({ hasCause: true, found: "content_blocked", spentBalance: false, hasReason: false }),
  "contentBlocked",
);
push(
  results,
  "refusal-too-long",
  providerRefusalNative({ hasCause: true, found: "context_too_long", spentBalance: false, hasReason: false }),
  "inputTooLong",
);
push(
  results,
  "refusal-invalid-reason",
  providerRefusalNative({ hasCause: true, found: "invalid_request", spentBalance: false, hasReason: true }),
  "requestRefusedReason",
);
push(
  results,
  "refusal-invalid",
  providerRefusalNative({ hasCause: true, found: "invalid_request", spentBalance: false, hasReason: false }),
  "requestRefused",
);
push(
  results,
  "refusal-none",
  providerRefusalNative({ hasCause: true, found: "timeout", spentBalance: false, hasReason: false }),
  "none",
);
push(
  results,
  "refusal-no-cause",
  providerRefusalNative({ hasCause: false, found: "billing", spentBalance: false, hasReason: false }),
  "none",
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
  throw new Error(`${report.failed} provider refusal case(s) differ. See ${join(outDir, "report.json")}`);
}
