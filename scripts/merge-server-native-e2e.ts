import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { operations as mcpToolsOps } from "../src/backend/agent/mcp-tools-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "merge-server-native-e2e");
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
  mcpToolsOps.mergeServerNative(
    {
      id: "srv1",
      name: "Old",
      transport: "http",
      enabled: true,
      command: "",
      args: [],
      env: [],
      envPassthrough: [],
      workingDirectory: "",
      url: "https://old.example.com",
      headers: [{ key: "Authorization", value: "old" }],
    },
    {
      name: "New",
      url: "https://new.example.com",
      headers: [
        { name: "authorization", value: "new" },
        { name: "X-Trace", value: "1" },
      ],
    },
  ),
);
const headers = isDynamicRecord(native) && Array.isArray(native.headers) ? native.headers : undefined;
results.push({
  name: "merge-server",
  pass:
    isDynamicRecord(native) &&
    native.transport === "http" &&
    native.url === "https://new.example.com" &&
    headers?.length === 2 &&
    isDynamicRecord(headers[0]) &&
    headers[0].key === "authorization" &&
    headers[0].value === "new",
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
  throw new Error(`${report.failed} merge server case(s) differ. See ${join(outDir, "report.json")}`);
}
