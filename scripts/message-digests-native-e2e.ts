import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as conversationRuntimeOps } from "../src/backend/agent/conversation-runtime-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "message-digests-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const messageJson = JSON.stringify({ id: "m1", text: "héllo" });
const results: CaseResult[] = [];
results.push({
  name: "message-bytes",
  pass: conversationRuntimeOps.messageBytesNative(messageJson) === Buffer.byteLength(messageJson, "utf8") + 1,
  nativeUsed: conversationRuntimeOps.messageBytesNative(messageJson) !== undefined,
});
const baseJson = JSON.stringify({ id: "s1", messages: [] });
const expectedSnapshot = Buffer.byteLength(baseJson, "utf8") + Buffer.byteLength(messageJson, "utf8") + 1 - 1;
results.push({
  name: "snapshot-bytes",
  pass: conversationRuntimeOps.snapshotBytesNative(baseJson, [messageJson]) === expectedSnapshot,
  nativeUsed: conversationRuntimeOps.snapshotBytesNative(baseJson, [messageJson]) !== undefined,
});
results.push({
  name: "snapshot-bytes-empty",
  pass: conversationRuntimeOps.snapshotBytesNative(baseJson, []) === Buffer.byteLength(baseJson, "utf8"),
  nativeUsed: conversationRuntimeOps.snapshotBytesNative(baseJson, []) !== undefined,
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
  throw new Error(`${report.failed} message digests case(s) differ. See ${join(outDir, "report.json")}`);
}
