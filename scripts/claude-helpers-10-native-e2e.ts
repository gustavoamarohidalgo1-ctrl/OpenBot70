import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-10-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: {
  name: string;
  fields: Parameters<typeof claudeHelpersOps.claudeReplyMessageIdNative>[0];
  expected: string;
}[] = [
  {
    name: "assistant-id",
    fields: { messageType: "assistant", isPlaceholder: false, messageId: "msg-1", eventId: null },
    expected: "msg-1",
  },
  {
    name: "assistant-placeholder",
    fields: { messageType: "assistant", isPlaceholder: true, messageId: "msg-1", eventId: null },
    expected: "",
  },
  {
    name: "stream-start",
    fields: { messageType: "stream_event", isPlaceholder: false, messageId: null, eventId: "msg-2" },
    expected: "msg-2",
  },
  {
    name: "other-type",
    fields: { messageType: "system", isPlaceholder: false, messageId: "msg-3", eventId: null },
    expected: "",
  },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = claudeHelpersOps.claudeReplyMessageIdNative(entry.fields);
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
  throw new Error(`${report.failed} claude helpers 10 case(s) differ. See ${join(outDir, "report.json")}`);
}
