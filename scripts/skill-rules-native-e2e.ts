import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as memoryReviewOps } from "../src/backend/agent/memory-review-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "skill-rules-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const autoRules = memoryReviewOps.skillRulesNative(true, true);
const askedRules = memoryReviewOps.skillRulesNative(false, false);
const results: CaseResult[] = [];
results.push({
  name: "skill-rules-auto",
  pass:
    autoRules !== undefined &&
    autoRules.length === 12 &&
    autoRules[0]?.startsWith("First decide whether to save a skill.") === true &&
    autoRules[1] === "Skill rules:",
  nativeUsed: autoRules !== undefined,
});
results.push({
  name: "skill-rules-asked",
  pass:
    askedRules !== undefined &&
    askedRules[0]?.startsWith("First decide whether to ask the user to save a skill.") === true &&
    askedRules[11]?.startsWith("- Write the message to the user as the agent") === true,
  nativeUsed: askedRules !== undefined,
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
  throw new Error(`${report.failed} skill rules case(s) differ. See ${join(outDir, "report.json")}`);
}
