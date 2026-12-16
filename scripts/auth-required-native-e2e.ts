import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { openCodeAuthRequiredNative } from "../src/backend/acp-flavor-opencode-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "auth-required-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | null | undefined): object | string | null | undefined {
  return text === undefined || text === null ? text : JSON.parse(text);
}
function baseFields(extra: DynamicRecord) {
  return {
    isRequestError: true,
    code: -32000,
    keylessRefusal: false,
    endpoint: null,
    model: "prov/model-1",
    freeModel: false,
    savedKey: false,
    refusalStatus: 401,
    savedKeyShadowed: false,
    provider: "prov",
    providerKeyStored: true,
    ...extra,
  };
}
const results: CaseResult[] = [];
const native = parseNative(openCodeAuthRequiredNative(baseFields({})));
results.push({
  name: "auth-required",
  pass: isDynamicRecord(native) && native.key === "providerKeyRefused" && native.provider === "prov",
  nativeUsed: native !== undefined && native !== null,
});
const endpoint = parseNative(
  openCodeAuthRequiredNative(baseFields({ endpoint: { name: "Mine", hasCredentials: false } })),
);
results.push({
  name: "auth-endpoint",
  pass: isDynamicRecord(endpoint) && endpoint.key === "endpointMissing" && endpoint.provider === "Mine",
  nativeUsed: endpoint !== undefined && endpoint !== null,
});
const none = openCodeAuthRequiredNative(baseFields({ isRequestError: false }));
results.push({
  name: "auth-none",
  pass: none === null,
  nativeUsed: none !== undefined,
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
  throw new Error(`${report.failed} auth required case(s) differ. See ${join(outDir, "report.json")}`);
}
