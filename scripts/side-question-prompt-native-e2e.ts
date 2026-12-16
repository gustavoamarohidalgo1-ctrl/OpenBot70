import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { earlierTurnLinesNative, sideQuestionPromptNative } from "../src/backend/agent/side-question-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "side-question-prompt-native-e2e");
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
const prompt = sideQuestionPromptNative({
  agent: { name: "Ada" },
  personality: "Be helpful.",
  profileJson: '{"name":"Ada"}',
  instructions: ["Rule one"],
  transcriptJson: '"chat text"',
  earlier: [],
  earlierJson: "[]",
  questionJson: '"why?"',
});
results.push({
  name: "side-question-prompt",
  pass:
    prompt !== undefined &&
    prompt.includes("Be helpful.") &&
    prompt.includes("<agent_profile>") &&
    prompt.includes("Rule one") &&
    prompt.includes("<chat>") &&
    !prompt.includes("<earlier_side_questions>") &&
    prompt.includes("<side_question>"),
  nativeUsed: prompt !== undefined,
});
const lines = parseNative(earlierTurnLinesNative({ answers: ["first", "second"], gaps: ["gap one"], maxAnswers: 8 }));
results.push({
  name: "earlier-turn-lines",
  pass: Array.isArray(lines) && lines[0] === "" && lines.includes("--- answer 1 ---") && lines.includes("- gap one"),
  nativeUsed: lines !== undefined,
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
  throw new Error(`${report.failed} side question prompt case(s) differ. See ${join(outDir, "report.json")}`);
}
