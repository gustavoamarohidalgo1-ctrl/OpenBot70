import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { describeMcpErrorNative } from "../src/backend/mcp-probe-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "describe-mcp-error-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): unknown {
  return text === undefined ? undefined : JSON.parse(text);
}
function baseFields(extra: Record<string, unknown>) {
  return {
    isTimeout: false,
    timeoutSeconds: 0,
    isUnauthorized: false,
    isExit: false,
    downloadFailed: false,
    exitOutput: "",
    transport: "stdio",
    connectionClosed: false,
    described: null,
    githubUnreachable: false,
    httpStatus: null,
    isNetworkFailure: false,
    isInitializeUnreadable: false,
    hasCredential: false,
    message: "boom",
    command: "myserver",
    redactedMessage: "boom",
    ...extra,
  };
}
const results: CaseResult[] = [];
function check(name: string, pass: boolean, native: unknown): void {
  results.push({ name, pass, nativeUsed: native !== undefined });
}
const timeout = parseNative(describeMcpErrorNative(baseFields({ isTimeout: true, timeoutSeconds: 12 })));
check("timeout", isDynamicRecord(timeout) && timeout.key === "timeout" && timeout.seconds === 12, timeout);
const exited = parseNative(describeMcpErrorNative(baseFields({ transport: "stdio", connectionClosed: true })));
check("exited", isDynamicRecord(exited) && exited.key === "exited", exited);
const enoent = parseNative(describeMcpErrorNative(baseFields({ message: "spawn ENOENT failed" })));
check(
  "command-not-found",
  isDynamicRecord(enoent) && enoent.key === "commandNotFound" && enoent.command === "myserver",
  enoent,
);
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
  throw new Error(`${report.failed} describe mcp error case(s) differ. See ${join(outDir, "report.json")}`);
}
