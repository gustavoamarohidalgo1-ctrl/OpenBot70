import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  browserProgressTextNative,
  isDynamicToolCallNative,
  reportedErrorNative,
  resultPartsNative,
} from "../src/backend/agent/thread-items-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "thread-items-3-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const progressCases: { name: string; tool: string; expected: string }[] = [
  { name: "open", tool: "open", expected: "opening" },
  { name: "navigate", tool: "navigate", expected: "opening" },
  { name: "snapshot", tool: "snapshot", expected: "reading" },
  { name: "click", tool: "click", expected: "clicking" },
  { name: "type", tool: "type", expected: "typing" },
  { name: "pay", tool: "request_near_payment", expected: "paying" },
  { name: "other", tool: "scroll", expected: "acting" },
];
const results: CaseResult[] = [];
for (const entry of progressCases) {
  const native = browserProgressTextNative(entry.tool);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
const dynamicCases: { name: string; value: unknown; expected: boolean }[] = [
  {
    name: "full",
    value: { threadId: "t", turnId: "u", callId: "c", namespace: null, tool: "read", arguments: {} },
    expected: true,
  },
  {
    name: "missing-arguments",
    value: { threadId: "t", turnId: "u", callId: "c", namespace: "ns", tool: "read" },
    expected: false,
  },
  {
    name: "bad-thread",
    value: { threadId: 1, turnId: "u", callId: "c", namespace: null, tool: "read", arguments: {} },
    expected: false,
  },
  { name: "not-record", value: [1, 2], expected: false },
];
for (const entry of dynamicCases) {
  const native = isDynamicToolCallNative(entry.value);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
results.push({
  name: "reported-short",
  pass: reportedErrorNative("plain text", 100, null) === "plain text",
  nativeUsed: reportedErrorNative("plain text", 100, null) !== undefined,
});
results.push({
  name: "reported-json-error",
  pass: reportedErrorNative('{"error":"boom"}', 4, "boom") === "boom",
  nativeUsed: reportedErrorNative('{"error":"boom"}', 4, "boom") !== undefined,
});
results.push({
  name: "result-parts",
  pass: JSON.stringify(resultPartsNative({ text: "  hello  " }, ["error", "text"])) === JSON.stringify(["hello"]),
  nativeUsed: resultPartsNative({ text: "hello" }, ["text"]) !== undefined,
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
  throw new Error(`${report.failed} thread items 3 case(s) differ. See ${join(outDir, "report.json")}`);
}
