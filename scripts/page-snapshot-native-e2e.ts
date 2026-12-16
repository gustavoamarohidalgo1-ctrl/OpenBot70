import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as conversationRuntimeOps } from "../src/backend/agent/conversation-runtime-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "page-snapshot-native-e2e");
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
const page = {
  agentId: "a1",
  threadId: "t1",
  activeTurnId: null,
  revision: 7,
  messages: [{ id: "m1", text: "hi" }],
};
const native = parseNative(conversationRuntimeOps.pageSnapshotNative(page));
results.push({
  name: "page-snapshot",
  pass: JSON.stringify(native) === JSON.stringify(page),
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
  throw new Error(`${report.failed} page snapshot case(s) differ. See ${join(outDir, "report.json")}`);
}
