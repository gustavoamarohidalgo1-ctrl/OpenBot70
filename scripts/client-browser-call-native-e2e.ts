import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isClientBrowserCallNative } from "../src/backend/agent/client-browser-call-native";
import { isClientBrowserCall } from "../src/backend/agent/client-browser-tools";

const outDir = join(import.meta.dir, "..", ".openbot-build", "client-browser-call-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly tool: string;
  readonly args: unknown;
  readonly nativeExpected: boolean;
}

const cases: Case[] = [
  { name: "open-chrome", tool: "open", args: { browser: "chrome" }, nativeExpected: true },
  { name: "open-other", tool: "open", args: { browser: "safari" }, nativeExpected: true },
  { name: "open-missing", tool: "open", args: {}, nativeExpected: true },
  { name: "navigate-tab", tool: "navigate", args: { tabId: "chrome:abc:1" }, nativeExpected: true },
  { name: "navigate-plain-tab", tool: "navigate", args: { tabId: "tab-1" }, nativeExpected: true },
  { name: "navigate-missing", tool: "navigate", args: {}, nativeExpected: true },
  { name: "non-record-null", tool: "open", args: null, nativeExpected: false },
  { name: "non-record-string", tool: "navigate", args: "chrome:x", nativeExpected: false },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_CLIENT_BROWSER_CALL_DISABLED = "1";
  const expected = isClientBrowserCall(entry.tool, entry.args);
  delete process.env.OPENBOT_CLIENT_BROWSER_CALL_DISABLED;
  const native = isClientBrowserCallNative(entry.tool, entry.args);
  const wired = isClientBrowserCall(entry.tool, entry.args);
  process.env.OPENBOT_CLIENT_BROWSER_CALL_DISABLED = "1";
  const fallback = isClientBrowserCall(entry.tool, entry.args);
  delete process.env.OPENBOT_CLIENT_BROWSER_CALL_DISABLED;
  const pass =
    wired === expected && fallback === expected && (entry.nativeExpected ? native === expected : native === undefined);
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
  throw new Error(`${report.failed} client browser call case(s) differ. See ${join(outDir, "report.json")}`);
}
