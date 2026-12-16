import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openCodeFailureCauseNative, openCodeRequestFailureNative } from "../src/backend/acp-flavor-opencode-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "opencode-failure-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface FailureFields {
  safetyRefusal: boolean;
  isRequestCode: boolean;
  detail: string;
  errorName: string | null;
  usageLimit: boolean;
  imageDiagnostic: boolean;
  unreadable: boolean;
  reasoningOverlap: boolean;
  outOfMemory: boolean;
  contextTooSmall: boolean;
  bodyLimit: boolean;
  nvidiaNotServed: boolean;
  nvidiaDegraded: boolean;
  matchedKey: string | null;
  connection: string;
  hasEndpointHost: boolean;
}
const baseFailure: FailureFields = {
  safetyRefusal: false,
  isRequestCode: true,
  detail: "detail text",
  errorName: null,
  usageLimit: false,
  imageDiagnostic: false,
  unreadable: false,
  reasoningOverlap: false,
  outOfMemory: false,
  contextTooSmall: false,
  bodyLimit: false,
  nvidiaNotServed: false,
  nvidiaDegraded: false,
  matchedKey: null,
  connection: "unknown",
  hasEndpointHost: false,
};
const results: CaseResult[] = [];
function checkFailure(name: string, overrides: Partial<typeof baseFailure>, expected: string): void {
  const native = openCodeRequestFailureNative({ ...baseFailure, ...overrides });
  results.push({ name, pass: native === expected, nativeUsed: native !== undefined });
}
checkFailure("failure-detail", {}, "detail");
checkFailure("failure-safety", { safetyRefusal: true }, "safety");
checkFailure("failure-not-request", { isRequestCode: false }, "detail");
checkFailure("failure-free-limit", { errorName: "provider.free-limit" }, "freeLimit");
checkFailure("failure-key-expired", { detail: "api key has expired for opencode console" }, "keyExpired");
checkFailure("failure-usage", { usageLimit: true }, "usageLimit");
checkFailure("failure-output-limit", { errorName: "output-limit" }, "outputLimit");
checkFailure(
  "failure-output-limit-endpoint",
  { errorName: "output-limit", hasEndpointHost: true },
  "outputLimitEndpoint",
);
checkFailure("failure-matched", { matchedKey: "error.provider.opencodeProviderFailed" }, "matched");
checkFailure("failure-internal", { errorName: "provider.internal" }, "providerFailedKey");
checkFailure("failure-no-route", { errorName: "provider.no-route" }, "modelUnavailableKey");
interface CauseFields {
  isRequestError: boolean;
  keylessRefusal: boolean;
  safetyRefusal: boolean;
  nvidiaNotServed: boolean;
  nvidiaDegraded: boolean;
  errorName: string | null;
  tablePresent: boolean;
  tableCause: string | null;
}
const causeBase: CauseFields = {
  isRequestError: true,
  keylessRefusal: false,
  safetyRefusal: false,
  nvidiaNotServed: false,
  nvidiaDegraded: false,
  errorName: null,
  tablePresent: false,
  tableCause: null,
};
function checkCause(name: string, overrides: Partial<typeof causeBase>, expected: string): void {
  const native = openCodeFailureCauseNative({ ...causeBase, ...overrides });
  results.push({ name, pass: native === expected, nativeUsed: native !== undefined });
}
checkCause("cause-none", {}, "");
checkCause("cause-not-request", { isRequestError: false }, "");
checkCause("cause-keyless", { keylessRefusal: true }, "authentication");
checkCause("cause-safety", { safetyRefusal: true }, "content_blocked");
checkCause("cause-table", { tablePresent: true, tableCause: "timeout" }, "timeout");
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
  throw new Error(`${report.failed} opencode failure case(s) differ. See ${join(outDir, "report.json")}`);
}
