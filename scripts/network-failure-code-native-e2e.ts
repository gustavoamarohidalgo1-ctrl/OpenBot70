import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { networkFailureCode } from "../src/backend/mcp-probe";
import { networkFailureCodeNative } from "../src/backend/network-failure-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "network-failure-code-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly error: unknown;
  readonly codes: (string | null)[];
}

const cases: Case[] = [
  { name: "direct", error: Object.assign(new Error("x"), { code: "ECONNREFUSED" }), codes: ["ECONNREFUSED"] },
  {
    name: "in-cause",
    error: Object.assign(new Error("wrap"), { cause: Object.assign(new Error("dns"), { code: "ENOTFOUND" }) }),
    codes: [null, "ENOTFOUND"],
  },
  { name: "none", error: new Error("x"), codes: [null] },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_NETWORK_FAILURE_DISABLED = "1";
  const expected = networkFailureCode(entry.error);
  delete process.env.OPENBOT_NETWORK_FAILURE_DISABLED;
  const nativeRaw = networkFailureCodeNative(entry.codes);
  const native = nativeRaw === undefined ? undefined : nativeRaw === "" ? null : nativeRaw;
  const wired = networkFailureCode(entry.error);
  process.env.OPENBOT_NETWORK_FAILURE_DISABLED = "1";
  const fallback = networkFailureCode(entry.error);
  delete process.env.OPENBOT_NETWORK_FAILURE_DISABLED;
  const pass = wired === expected && fallback === expected && native === expected;
  results.push({ name: entry.name, pass, nativeUsed: nativeRaw !== undefined });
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
  throw new Error(`${report.failed} network failure code case(s) differ. See ${join(outDir, "report.json")}`);
}
