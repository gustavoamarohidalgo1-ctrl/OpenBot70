import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { type CauseCode, classifyFailure } from "@openbot/telemetry";
import { isSpentBalanceDiagnostic } from "../src/backend/agent/provider-diagnostics";
import * as workflowNative from "../src/backend/agent/workflow-generation-error-native";
import type { NativeRecord } from "../src/backend/native-request";
import { nativeLibrary } from "../src/backend/native-request";

const callNative = nativeLibrary("agent/provider-refusal-kind");

function providerRefusalKindNative(input: NativeRecord<"ProviderRefusalKindInput">): string | null | undefined {
  const result = callNative({ op: "providerRefusalKindAll", ...input });
  if (result === undefined) return undefined;
  if (result.value === null) return null;
  if (!isDynamicRecord(result.value) || typeof result.value.code !== "string") return undefined;
  return result.value.code;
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
  const decision = useWorkflow ? workflowNative.providerRefusalNative(fields) : undefined;
  const code = decision ?? providerRefusalKindNative(fields);
  if (code === "none" || !said) return null;
  const text = workflowNative.workflowErrorText(code, reason ?? "");
  if (text !== undefined) return text;
  throw new Error("Native operation is unavailable.");
}

function providerRefusalDecision(failure: Error | null, reason: string | null): string | null {
  return refusalFor(failure, reason, false);
}

function refusalText(code: string | null | undefined): string | null | undefined {
  if (code === undefined || code === null) return code;
  if (code === "refusedReason") return sourceText("error.workflow.modelRefusedReason", { reason: "reason here" });
  if (code === "none") return null;
  return code;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-refusal-kind-native-e2e");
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
    name: "refusal-permission",
    run: () => providerRefusalDecision(new Error("x", { cause: new Error("permission denied") }), "reason here"),
    native: () =>
      refusalText(
        providerRefusalKindNative({ hasCause: true, found: "permission", spentBalance: false, hasReason: true }),
      ),
  },
  {
    name: "refusal-no-cause",
    run: () => providerRefusalDecision(new Error("x"), null),
    native: () =>
      providerRefusalKindNative({ hasCause: false, found: "unknown", spentBalance: false, hasReason: false }),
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
    `${report.failed} provider-refusal-kind-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
