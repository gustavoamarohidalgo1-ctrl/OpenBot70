import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mayDrainNative, visibleAgentsNative } from "../src/backend/agent/duplication-visible-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "duplication-visible-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const drainCases: { name: string; pendingHas: boolean; duplicatingHas: boolean; expected: boolean }[] = [
  { name: "both-free", pendingHas: false, duplicatingHas: false, expected: true },
  { name: "pending", pendingHas: true, duplicatingHas: false, expected: false },
  { name: "duplicating", pendingHas: false, duplicatingHas: true, expected: false },
  { name: "both", pendingHas: true, duplicatingHas: true, expected: false },
];

const visibleCases: { name: string; agentIds: string[]; pendingIds: string[] }[] = [
  { name: "none-pending", agentIds: ["a", "b", "c"], pendingIds: [] },
  { name: "one-pending", agentIds: ["a", "b", "c"], pendingIds: ["b"] },
  { name: "all-pending", agentIds: ["a", "b"], pendingIds: ["a", "b"] },
  { name: "empty", agentIds: [], pendingIds: ["a"] },
];
const results: CaseResult[] = [];
for (const entry of drainCases) {
  const native = mayDrainNative(entry.pendingHas, entry.duplicatingHas);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
for (const entry of visibleCases) {
  const expected = entry.agentIds.filter((id) => !entry.pendingIds.includes(id));
  const native = visibleAgentsNative(entry.agentIds, entry.pendingIds);
  results.push({
    name: entry.name,
    pass: JSON.stringify(native) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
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
  throw new Error(`${report.failed} duplication visible case(s) differ. See ${join(outDir, "report.json")}`);
}
