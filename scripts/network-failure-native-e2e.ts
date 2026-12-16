import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isNetworkFailure } from "../src/backend/mcp-probe";
import { isNetworkFailureNative } from "../src/backend/network-failure-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "network-failure-native-e2e");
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
  readonly fetchFailed: boolean;
}

const cases: Case[] = [
  {
    name: "refused",
    error: Object.assign(new Error("connect failed"), { code: "ECONNREFUSED" }),
    codes: ["ECONNREFUSED"],
    fetchFailed: false,
  },
  {
    name: "dns-in-cause",
    error: Object.assign(new Error("wrap"), {
      cause: Object.assign(new Error("dns"), { code: "ENOTFOUND" }),
    }),
    codes: [null, "ENOTFOUND"],
    fetchFailed: false,
  },
  {
    name: "fetch-failed-type",
    error: new TypeError("fetch failed"),
    codes: [null],
    fetchFailed: true,
  },
  {
    name: "other-code",
    error: Object.assign(new Error("x"), { code: "EACCES" }),
    codes: ["EACCES"],
    fetchFailed: false,
  },
  { name: "plain", error: new Error("x"), codes: [null], fetchFailed: false },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_NETWORK_FAILURE_DISABLED = "1";
  const expected = isNetworkFailure(entry.error);
  delete process.env.OPENBOT_NETWORK_FAILURE_DISABLED;
  const native = isNetworkFailureNative(entry.codes, entry.fetchFailed);
  const wired = isNetworkFailure(entry.error);
  process.env.OPENBOT_NETWORK_FAILURE_DISABLED = "1";
  const fallback = isNetworkFailure(entry.error);
  delete process.env.OPENBOT_NETWORK_FAILURE_DISABLED;
  const pass = wired === expected && fallback === expected && native === expected;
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
  throw new Error(`${report.failed} network failure case(s) differ. See ${join(outDir, "report.json")}`);
}
