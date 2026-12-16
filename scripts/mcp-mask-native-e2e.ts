import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { maskValues, redactMcpRecord } from "../src/backend/mcp-redaction";
import { maskTextsNative, maskValuesNative } from "../src/backend/mcp-redaction-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "mcp-mask-native-e2e");
mkdirSync(outDir, { recursive: true });

interface MaskCase {
  readonly name: string;
  readonly text: string;
  readonly values: readonly string[];
  readonly nativeExpected: boolean;
}

const cases: MaskCase[] = [
  {
    name: "single-secret",
    text: "Key sk-ant-api03-abcdefghijkl, header magpie-token-77",
    values: ["magpie-token-77"],
    nativeExpected: true,
  },
  {
    name: "repeated-occurrences",
    text: "hunter22 and hunter22 again hunter22",
    values: ["hunter22"],
    nativeExpected: true,
  },
  { name: "start-and-end", text: "hunter22 middle hunter22", values: ["hunter22"], nativeExpected: true },
  { name: "whole-text", text: "48291375", values: ["48291375"], nativeExpected: true },
  { name: "no-match", text: "nothing to hide here", values: ["absent-value-1"], nativeExpected: true },
  { name: "empty-text", text: "", values: ["hunter22"], nativeExpected: true },
  { name: "empty-values", text: "hunter22 stays in fallback rules only", values: [], nativeExpected: true },
  {
    name: "short-values-skipped",
    text: "abc ab a hunter22",
    values: ["abc", "ab", "", "hunter22"],
    nativeExpected: true,
  },
  { name: "exactly-four-masked", text: "code abcd code wxyz", values: ["abcd", "wxyz"], nativeExpected: true },
  {
    name: "config-literals-kept",
    text: "true FALSE Null none TRUE false",
    values: ["true", "FALSE", "Null", "none", "TRUE", "false"],
    nativeExpected: true,
  },
  { name: "config-literal-with-space-masked", text: "none shall pass", values: ["none "], nativeExpected: true },
  {
    name: "secret-next-to-literal",
    text: "PIN=hunter22 DEBUG=true",
    values: ["true", "hunter22"],
    nativeExpected: true,
  },
  { name: "order-long-first", text: "value hunter22 end", values: ["hunter22", "hunter"], nativeExpected: true },
  { name: "order-short-first", text: "value hunter22 end", values: ["hunter", "hunter22"], nativeExpected: true },
  { name: "overlap-left-to-right", text: "aaaaaa", values: ["aaaa"], nativeExpected: true },
  { name: "overlap-values", text: "xabcd1234efghy", values: ["abcd1234", "cdef"], nativeExpected: true },
  { name: "adjacent-secrets", text: "aaaa1111 bbbb2222", values: ["aaaa1111", "bbbb2222"], nativeExpected: true },
  { name: "duplicate-values", text: "hunter22 hunter22", values: ["hunter22", "hunter22"], nativeExpected: true },
  { name: "regex-characters-literal", text: "a+b*c?d(e) and a+b*c?d(e)", values: ["a+b*c?d(e)"], nativeExpected: true },
  {
    name: "dot-and-backslash-literal",
    text: "path C:\\secrets\\token-99 end",
    values: ["C:\\secrets\\token-99"],
    nativeExpected: true,
  },
  {
    name: "newline-in-value",
    text: "first line1\nline2pass second",
    values: ["line1\nline2pass"],
    nativeExpected: true,
  },
  { name: "tab-in-text", text: "a\thunter22\tb", values: ["hunter22"], nativeExpected: true },
  { name: "crlf-in-text", text: "one\r\nhunter22\r\nthree", values: ["hunter22"], nativeExpected: true },
  { name: "mask-already-in-text", text: "seen ••• then hunter22", values: ["hunter22"], nativeExpected: false },
  {
    name: "created-occurrence-needs-order",
    text: "seXXXXcret and secret",
    values: ["XXXX", "secret"],
    nativeExpected: true,
  },
  {
    name: "many-values",
    text: "v0 v1 v2 v3 v4 v5 v6 v7 v8 v9",
    values: ["v0xx", "v1xx", "v2xx", "v3xx", "v4xx", "v5xx", "v6xx", "v7xx", "v8xx", "v9xx"],
    nativeExpected: true,
  },
  { name: "many-repeats", text: "token hunter22 ".repeat(200), values: ["hunter22"], nativeExpected: true },
  {
    name: "email-kept-secret-masked",
    text: "admin@example.com password=hunter2",
    values: ["hunter2"],
    nativeExpected: true,
  },
  { name: "fallback-nonascii-text", text: "café hunter22", values: ["hunter22"], nativeExpected: false },
  { name: "fallback-nonascii-value", text: "key pässword123 end", values: ["pässword123"], nativeExpected: false },
  { name: "fallback-astral-value", text: "key 🔑🔑 end", values: ["🔑🔑"], nativeExpected: false },
  { name: "fallback-bullet-value", text: "key •••-secret1 end", values: ["•••-secret1"], nativeExpected: false },
];

const results: Array<{ name: string; pass: boolean; nativeUsed: boolean }> = [];
for (const entry of cases) {
  process.env.OPENBOT_MCP_MASK_DISABLED = "1";
  const expected = maskValues(entry.text, entry.values);
  delete process.env.OPENBOT_MCP_MASK_DISABLED;
  const native = maskValuesNative(entry.text, entry.values);
  const wired = maskValues(entry.text, entry.values);
  const pass = wired === expected && (entry.nativeExpected ? native === expected : native === undefined);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
}

interface BatchCase {
  readonly name: string;
  readonly texts: readonly string[];
  readonly values: readonly string[];
  readonly nativeExpected: boolean;
}

const batchCases: BatchCase[] = [
  { name: "batch-basic", texts: ["hunter22 one", "two hunter22", "clean"], values: ["hunter22"], nativeExpected: true },
  { name: "batch-empty", texts: [], values: ["hunter22"], nativeExpected: true },
  {
    name: "batch-config-literals",
    texts: ["true hunter22", "NULL", "none shall pass"],
    values: ["true", "hunter22", "NULL", "none "],
    nativeExpected: true,
  },
  { name: "batch-order", texts: ["hunter22", "hunter22"], values: ["hunter", "hunter22"], nativeExpected: true },
  { name: "batch-fallback-nonascii", texts: ["café hunter22"], values: ["hunter22"], nativeExpected: false },
];

for (const entry of batchCases) {
  process.env.OPENBOT_MCP_MASK_DISABLED = "1";
  const expected = entry.texts.map((text) => maskValues(text, entry.values));
  delete process.env.OPENBOT_MCP_MASK_DISABLED;
  const native = maskTextsNative(entry.texts, entry.values);
  const nativePass = entry.nativeExpected ? JSON.stringify(native) === JSON.stringify(expected) : native === undefined;
  results.push({ name: `batch:${entry.name}`, pass: nativePass, nativeUsed: native !== undefined });
}

interface RecordCase {
  readonly name: string;
  readonly record: unknown;
  readonly values: readonly string[];
}

const recordCases: RecordCase[] = [
  {
    name: "record-secret-key-and-values",
    record: {
      refresh_token: "abc123def456",
      mode: "token auth",
      count: 3,
      nested: { pin: 48291375, list: ["hunter22", true, null] },
    },
    values: ["token", "hunter22", "48291375"],
  },
  {
    name: "record-config-literals",
    record: { enabled: true, label: "true story", flag: "QA_READY=TRUE", note: null },
    values: ["true", "null", "TRUE"],
  },
  {
    name: "record-nonascii-fallback",
    record: { note: "café hunter22" },
    values: ["hunter22"],
  },
];

for (const entry of recordCases) {
  process.env.OPENBOT_MCP_MASK_DISABLED = "1";
  const expected = redactMcpRecord(entry.record, entry.values);
  delete process.env.OPENBOT_MCP_MASK_DISABLED;
  const wired = redactMcpRecord(entry.record, entry.values);
  results.push({
    name: `record:${entry.name}`,
    pass: JSON.stringify(wired) === JSON.stringify(expected),
    nativeUsed: false,
  });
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
  throw new Error(`${report.failed} MCP mask case(s) differ. See ${join(outDir, "report.json")}`);
}
