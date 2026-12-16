import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { channelResultIdNative } from "../src/backend/channel-result-id-native";
import { channelResultId } from "../src/backend/channel-service";

const outDir = join(import.meta.dir, "..", ".openbot-build", "channel-result-id-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly id: string;
  readonly revision: number;
}

const cases: Case[] = [
  { name: "zero", id: "task-1", revision: 0 },
  { name: "one", id: "task-1", revision: 1 },
  { name: "large", id: "assign-42", revision: 9007199254740991 },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_CHANNEL_RESULT_ID_DISABLED = "1";
  const expected = channelResultId({ id: entry.id, taskRevision: entry.revision });
  delete process.env.OPENBOT_CHANNEL_RESULT_ID_DISABLED;
  const native = channelResultIdNative(entry.id, entry.revision);
  const wired = channelResultId({ id: entry.id, taskRevision: entry.revision });
  process.env.OPENBOT_CHANNEL_RESULT_ID_DISABLED = "1";
  const fallback = channelResultId({ id: entry.id, taskRevision: entry.revision });
  delete process.env.OPENBOT_CHANNEL_RESULT_ID_DISABLED;
  const pass = wired === expected && fallback === expected && native === expected;
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} channel result id case(s) differ. See ${join(outDir, "report.json")}`);
}
