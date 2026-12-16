import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as memoryReviewOps } from "../src/backend/agent/memory-review-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "memory-review-prompt-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const fields = {
  languageLine: "LANG",
  skillRulesLines: ["SKILL-RULE-1", "SKILL-RULE-2"],
  hasSkillInput: true,
  automatic: false,
  hasBrowsing: false,
  profileJson: "PROFILE",
  memoriesJson: "MEMORIES",
  skillsJson: "SKILLS",
  earlierJson: "EARLIER",
  workStepsJson: "STEPS",
  chatJson: "CHAT",
  browsingJson: "",
  operationLimit: 20,
  agentMemoryTextLimit: 4000,
  skillSuggestionCharacters: 600,
};
const results: CaseResult[] = [];
const native = memoryReviewOps.memoryReviewPromptNative(fields) ?? "";
results.push({
  name: "memory-review-prompt",
  pass:
    native.includes("LANG") &&
    native.includes("SKILL-RULE-1") &&
    native.includes("Then decide the memories. Memory rules:") &&
    native.includes("PROFILE") &&
    native.includes("MEMORIES") &&
    native.includes("SKILLS") &&
    native.includes("STEPS") &&
    native.includes("CHAT") &&
    native.includes("ask to save"),
  nativeUsed: native !== "",
});
const noSkill =
  memoryReviewOps.memoryReviewPromptNative({ ...fields, hasSkillInput: false, skillRulesLines: [] }) ?? "";
results.push({
  name: "memory-review-no-skill",
  pass: noSkill.includes("\nRules:\n") && !noSkill.includes("SKILL-RULE-1"),
  nativeUsed: noSkill !== "",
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
  throw new Error(`${report.failed} memory review prompt case(s) differ. See ${join(outDir, "report.json")}`);
}
