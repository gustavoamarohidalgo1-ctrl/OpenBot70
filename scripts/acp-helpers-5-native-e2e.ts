import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-5-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const leadingCases: {
  name: string;
  fields: Parameters<typeof acpHelpersOps.withLeadingThoughtNative>[0];
  expected: string;
}[] = [
  {
    name: "split",
    fields: { itemType: "agentMessage", phase: "final_answer", text: "think answer", thought: "think" },
    expected: "split",
  },
  {
    name: "commentary-phase",
    fields: { itemType: "agentMessage", phase: "commentary", text: "hi", thought: "t" },
    expected: "keep",
  },
  {
    name: "no-split",
    fields: { itemType: "agentMessage", phase: "final_answer", text: "hi", thought: null },
    expected: "keep",
  },
  {
    name: "empty-text",
    fields: { itemType: "agentMessage", phase: "final_answer", text: "", thought: "t" },
    expected: "keep",
  },
];

const shownCases: { name: string; fields: Parameters<typeof acpHelpersOps.shownEntryIdNative>[0]; expected: string }[] =
  [
    {
      name: "tool-keyed",
      fields: { kind: "tool_call", toolCallId: "call-1", keyedId: "sess:call-1", messageId: null },
      expected: "sess:call-1",
    },
    {
      name: "tool-plain",
      fields: { kind: "tool_call_update", toolCallId: "call-2", keyedId: null, messageId: null },
      expected: "call-2",
    },
    {
      name: "chunk",
      fields: { kind: "agent_message_chunk", toolCallId: null, keyedId: null, messageId: "msg-9" },
      expected: "msg-9",
    },
    {
      name: "other",
      fields: { kind: "agent_thought_chunk", toolCallId: null, keyedId: null, messageId: null },
      expected: "",
    },
  ];
const results: CaseResult[] = [];
for (const entry of leadingCases) {
  const native = acpHelpersOps.withLeadingThoughtNative(entry.fields);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
for (const entry of shownCases) {
  const native = acpHelpersOps.shownEntryIdNative(entry.fields);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} acp helpers 5 case(s) differ. See ${join(outDir, "report.json")}`);
}
