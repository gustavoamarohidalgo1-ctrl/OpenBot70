import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { autoApproveDecision } from "../src/backend/agent/approval-automation";
import { autoApproveDecisionNative } from "../src/backend/agent/approval-automation-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "approval-automation-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly sandboxed: boolean;
  readonly autoApproves: boolean;
  readonly expected: boolean;
}

const cases: Case[] = [
  { name: "sandboxed-auto", sandboxed: true, autoApproves: true, expected: false },
  { name: "sandboxed-never", sandboxed: true, autoApproves: false, expected: false },
  { name: "open-auto", sandboxed: false, autoApproves: true, expected: true },
  { name: "open-never", sandboxed: false, autoApproves: false, expected: false },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_APPROVAL_AUTOMATION_DISABLED = "1";
  const expected = autoApproveDecision(entry.sandboxed, entry.autoApproves);
  delete process.env.OPENBOT_APPROVAL_AUTOMATION_DISABLED;
  const native = autoApproveDecisionNative(entry.sandboxed, entry.autoApproves);
  const wired = autoApproveDecision(entry.sandboxed, entry.autoApproves);
  process.env.OPENBOT_APPROVAL_AUTOMATION_DISABLED = "1";
  const fallback = autoApproveDecision(entry.sandboxed, entry.autoApproves);
  delete process.env.OPENBOT_APPROVAL_AUTOMATION_DISABLED;
  const pass = wired === expected && fallback === expected && native === entry.expected && expected === entry.expected;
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
  throw new Error(`${report.failed} approval automation case(s) differ. See ${join(outDir, "report.json")}`);
}
