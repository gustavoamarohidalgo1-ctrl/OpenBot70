import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps, withLoadedMessageIdsNative } from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-10-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const dynamicCases: { name: string; value: unknown; expected: boolean }[] = [
  { name: "text-item", value: { success: true, contentItems: [{ type: "inputText", text: "hi" }] }, expected: true },
  {
    name: "image-item",
    value: { success: false, contentItems: [{ type: "inputImage", imageUrl: "https://x/y.png" }] },
    expected: true,
  },
  { name: "empty-items", value: { success: true, contentItems: [] }, expected: true },
  { name: "missing-success", value: { contentItems: [] }, expected: false },
  { name: "bad-item", value: { success: true, contentItems: [{ type: "inputText" }] }, expected: false },
  { name: "not-record", value: "nope", expected: false },
];

const shownCases: {
  name: string;
  tail: { text: string; thought: string };
  kind: string;
  contentType: string;
  contentText: string | null;
  expected: string;
}[] = [
  {
    name: "message",
    tail: { text: "a", thought: "t" },
    kind: "agent_message_chunk",
    contentType: "text",
    contentText: "b",
    expected: '{"text":"ab","thought":"t"}',
  },
  {
    name: "thought",
    tail: { text: "a", thought: "t" },
    kind: "agent_thought_chunk",
    contentType: "text",
    contentText: "u",
    expected: '{"text":"a","thought":"tu"}',
  },
  {
    name: "other-kind",
    tail: { text: "a", thought: "t" },
    kind: "tool_call",
    contentType: "text",
    contentText: "b",
    expected: '{"text":"a","thought":"t"}',
  },
];
const results: CaseResult[] = [];
for (const entry of dynamicCases) {
  const native = acpHelpersOps.isDynamicToolResultNative(entry.value);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
for (const entry of shownCases) {
  const native = acpHelpersOps.withShownTextNative(entry.tail, entry.kind, entry.contentType, entry.contentText);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
const sessionCases: {
  name: string;
  fields: Parameters<typeof acpHelpersOps.isSessionNotFoundNative>[0];
  expected: boolean;
}[] = [
  {
    name: "not-request",
    fields: {
      isRequestError: false,
      flavored: null,
      code: -32002,
      dataSessionId: "s1",
      dataUri: null,
      messageIncludes: true,
      sessionId: "s1",
    },
    expected: false,
  },
  {
    name: "flavored-false",
    fields: {
      isRequestError: true,
      flavored: false,
      code: -32002,
      dataSessionId: "s1",
      dataUri: null,
      messageIncludes: true,
      sessionId: "s1",
    },
    expected: false,
  },
  {
    name: "data-match",
    fields: {
      isRequestError: true,
      flavored: null,
      code: -32002,
      dataSessionId: "s1",
      dataUri: null,
      messageIncludes: false,
      sessionId: "s1",
    },
    expected: true,
  },
  {
    name: "uri-match",
    fields: {
      isRequestError: true,
      flavored: null,
      code: -32002,
      dataSessionId: null,
      dataUri: "s2",
      messageIncludes: false,
      sessionId: "s2",
    },
    expected: true,
  },
  {
    name: "message-match",
    fields: {
      isRequestError: true,
      flavored: null,
      code: -32002,
      dataSessionId: null,
      dataUri: null,
      messageIncludes: true,
      sessionId: "s3",
    },
    expected: true,
  },
  {
    name: "wrong-code",
    fields: {
      isRequestError: true,
      flavored: null,
      code: -32000,
      dataSessionId: "s1",
      dataUri: null,
      messageIncludes: true,
      sessionId: "s1",
    },
    expected: false,
  },
];
for (const entry of sessionCases) {
  const native = acpHelpersOps.isSessionNotFoundNative(entry.fields);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
const loaded = withLoadedMessageIdsNative([
  { isTool: true, key: "k1", isChunk: false, messageId: null },
  { isTool: false, key: null, isChunk: true, messageId: null },
  { isTool: false, key: null, isChunk: true, messageId: "given" },
  { isTool: false, key: null, isChunk: false, messageId: null },
  { isTool: false, key: null, isChunk: true, messageId: null },
]);
results.push({
  name: "loaded-ids",
  pass: JSON.stringify(loaded) === JSON.stringify([null, "loaded:k1:1", null, null, "loaded:k1:2"]),
  nativeUsed: loaded !== undefined,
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
  throw new Error(`${report.failed} acp helpers 10 case(s) differ. See ${join(outDir, "report.json")}`);
}
