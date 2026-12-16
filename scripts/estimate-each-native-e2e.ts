import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { estimateEachRequestNative } from "../src/backend/agent/usage-pricing-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "estimate-each-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
const native = parseNative(
  estimateEachRequestNative({
    tokens: { uncachedInput: 100, cachedInput: 10, cacheCreation: 0, output: 20 },
    requests: [
      { uncachedInput: 60, cachedInput: 10, cacheCreation: 0, output: 10 },
      { uncachedInput: 40, cachedInput: 0, cacheCreation: 0, output: 10 },
    ],
    estimates: [
      { cost: 0.5, basis: "per-token" },
      { cost: 0.25, basis: "per-token" },
    ],
  }),
);
results.push({
  name: "estimate-each",
  pass: isDynamicRecord(native) && native.cost === 0.75 && native.basis === "per-token",
  nativeUsed: native !== undefined,
});
const mismatch = parseNative(
  estimateEachRequestNative({
    tokens: { uncachedInput: 999, cachedInput: 10, cacheCreation: 0, output: 20 },
    requests: [{ uncachedInput: 60, cachedInput: 10, cacheCreation: 0, output: 10 }],
    estimates: [{ cost: 0.5, basis: "per-token" }],
  }),
);
results.push({
  name: "estimate-each-mismatch",
  pass: isDynamicRecord(mismatch) && mismatch.cost === null && mismatch.basis === null,
  nativeUsed: mismatch !== undefined,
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
  throw new Error(`${report.failed} estimate each case(s) differ. See ${join(outDir, "report.json")}`);
}
