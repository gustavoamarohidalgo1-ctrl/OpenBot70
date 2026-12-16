import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-8-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: {
  name: string;
  idleMs: number;
  waiting: number;
  quietMs: number;
  allExecute: boolean;
  expected: boolean;
}[] = [
  { name: "quiet", idleMs: 5000, waiting: 0, quietMs: 3000, allExecute: true, expected: true },
  { name: "too-soon", idleMs: 1000, waiting: 0, quietMs: 3000, allExecute: true, expected: false },
  { name: "waiting-user", idleMs: 5000, waiting: 1, quietMs: 3000, allExecute: true, expected: false },
  { name: "other-items", idleMs: 5000, waiting: 0, quietMs: 3000, allExecute: false, expected: false },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = acpHelpersOps.ownReplyQuietNative(entry.idleMs, entry.waiting, entry.quietMs, entry.allExecute);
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
  throw new Error(`${report.failed} acp helpers 8 case(s) differ. See ${join(outDir, "report.json")}`);
}
