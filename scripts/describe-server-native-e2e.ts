import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { operations as mcpToolsOps } from "../src/backend/agent/mcp-tools-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "describe-server-native-e2e");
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
  mcpToolsOps.describeServerNative({
    config: {
      id: "srv1",
      name: "Pipe",
      transport: "http",
      enabled: true,
      url: "https://example.com/mcp",
      headers: [{ key: "Authorization", value: "x" }],
    },
    signIns: [{ mcpServerId: "srv1", signedIn: true, needsSignIn: false }],
    addressedUrl: "https://example.com/mcp",
  }),
);
results.push({
  name: "describe-server",
  pass:
    isDynamicRecord(native) &&
    native.transport === "http" &&
    native.signedIn === true &&
    Array.isArray(native.headerNames) &&
    native.headerNames[0] === "Authorization" &&
    !("needsSignIn" in native),
  nativeUsed: native !== undefined,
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
  throw new Error(`${report.failed} describe server case(s) differ. See ${join(outDir, "report.json")}`);
}
