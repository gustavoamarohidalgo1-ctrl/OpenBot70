import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-7-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const ownCases: { name: string; kind: string; status: string | null; expected: string }[] = [
  { name: "tool-completed", kind: "tool_call_update", status: "completed", expected: "reported" },
  { name: "tool-running", kind: "tool_call_update", status: "running", expected: "" },
  { name: "other-kind", kind: "agent_message_chunk", status: null, expected: "open" },
  { name: "unknown-kind", kind: "something_else", status: null, expected: "" },
];

const openCases: {
  name: string;
  fields: Parameters<typeof acpHelpersOps.openReplyMessageIdNative>[0];
  expected: string;
}[] = [
  { name: "hidden", fields: { hidden: true, hiddenId: "h1", hasText: true, textId: "t1" }, expected: "h1" },
  { name: "visible-text", fields: { hidden: false, hiddenId: null, hasText: true, textId: "t1" }, expected: "t1" },
  { name: "visible-empty", fields: { hidden: false, hiddenId: null, hasText: false, textId: null }, expected: "" },
];
const results: CaseResult[] = [];
for (const entry of ownCases) {
  const native = acpHelpersOps.ownReplyStepNative(entry.kind, entry.status);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
for (const entry of openCases) {
  const native = acpHelpersOps.openReplyMessageIdNative(entry.fields);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
const steerCases: {
  name: string;
  fields: Parameters<typeof acpHelpersOps.answersSteerNative>[0];
  expected: boolean;
}[] = [
  { name: "steer-yes", fields: { equalIds: true, sdkFailureNull: true, textToolCallNull: true }, expected: true },
  {
    name: "steer-other-id",
    fields: { equalIds: false, sdkFailureNull: true, textToolCallNull: true },
    expected: false,
  },
  { name: "steer-failed", fields: { equalIds: true, sdkFailureNull: false, textToolCallNull: true }, expected: false },
];
for (const entry of steerCases) {
  const native = acpHelpersOps.answersSteerNative(entry.fields);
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
  throw new Error(`${report.failed} acp helpers 7 case(s) differ. See ${join(outDir, "report.json")}`);
}
