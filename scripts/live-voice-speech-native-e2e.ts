import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as liveVoiceClassifyOps } from "../src/backend/agent/live-voice-classify-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "live-voice-speech-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: { name: string; byteLen: number; limit: number; expected: boolean }[] = [
  { name: "empty", byteLen: 0, limit: 600, expected: true },
  { name: "at-limit", byteLen: 600, limit: 600, expected: true },
  { name: "over-limit", byteLen: 601, limit: 600, expected: false },
  { name: "large", byteLen: 5000, limit: 600, expected: false },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = liveVoiceClassifyOps.speechVerbatimNative(entry.byteLen, entry.limit);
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
  throw new Error(`${report.failed} live voice speech case(s) differ. See ${join(outDir, "report.json")}`);
}
