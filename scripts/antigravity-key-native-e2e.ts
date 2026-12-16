import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { antigravityKeyPlanNative } from "../src/backend/antigravity-key-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "antigravity-key-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];
const saved = antigravityKeyPlanNative({
  accountPresent: false,
  accountKey: null,
  hasGateway: false,
  hasGeminiKey: false,
  apiKeyValue: "saved-key",
});
results.push({
  name: "saved-key",
  pass: saved?.savedKey === "saved-key" && saved?.usedKey === "saved-key",
  nativeUsed: saved !== undefined,
});
const blocked = antigravityKeyPlanNative({
  accountPresent: false,
  accountKey: null,
  hasGateway: true,
  hasGeminiKey: false,
  apiKeyValue: "saved-key",
});
results.push({
  name: "gateway-blocks",
  pass: blocked?.savedKey === null && blocked?.usedKey === null,
  nativeUsed: blocked !== undefined,
});
const account = antigravityKeyPlanNative({
  accountPresent: true,
  accountKey: "account-key",
  hasGateway: false,
  hasGeminiKey: false,
  apiKeyValue: null,
});
results.push({
  name: "account-key",
  pass: account?.accountKey === "account-key" && account?.usedKey === "account-key",
  nativeUsed: account !== undefined,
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
  throw new Error(`${report.failed} antigravity key case(s) differ. See ${join(outDir, "report.json")}`);
}
