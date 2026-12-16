import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LearnedSkillSource } from "../src/backend/agent/skill-learning";
import { revisionKeepsSkill, writerCanRevise } from "../src/backend/agent/skill-learning";
import {
  revisionKeepsSkillNative,
  skillWriterPromptNative,
  writerCanReviseNative,
} from "../src/backend/agent/skill-learning-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "skill-learning-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function source(instructions: string): LearnedSkillSource {
  return { description: "d", instructions, revision: 1 };
}

interface ReviseCase {
  readonly name: string;
  readonly instructions: string;
  readonly nativeExpected: boolean;
}

const reviseCases: ReviseCase[] = [
  { name: "short-instructions", instructions: "short skill text", nativeExpected: true },
  { name: "empty-instructions", instructions: "", nativeExpected: true },
  { name: "exactly-at-room-limit", instructions: "x".repeat(10_000), nativeExpected: true },
  { name: "one-over-room-limit", instructions: "x".repeat(10_001), nativeExpected: true },
  { name: "padded-at-limit", instructions: `  ${"y".repeat(10_000)}  \n`, nativeExpected: true },
  { name: "padded-over-limit", instructions: `  ${"y".repeat(10_001)}`, nativeExpected: true },
  { name: "nonascii-fallback", instructions: `café ${"z".repeat(100)}`, nativeExpected: false },
];

for (const entry of reviseCases) {
  process.env.OPENBOT_SKILL_LEARNING_DISABLED = "1";
  const expected = writerCanRevise(source(entry.instructions));
  delete process.env.OPENBOT_SKILL_LEARNING_DISABLED;
  const native = writerCanReviseNative(entry.instructions, 10_000);
  record(
    `revise:${entry.name}`,
    writerCanRevise(source(entry.instructions)) === expected &&
      (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

interface KeepsCase {
  readonly name: string;
  readonly before: string;
  readonly after: string;
  readonly nativeExpected: boolean;
}

const keepsCases: KeepsCase[] = [
  { name: "identical", before: "same text here", after: "same text here", nativeExpected: true },
  { name: "both-empty", before: "", after: "", nativeExpected: true },
  { name: "drop-within-share", before: "a".repeat(1000), after: "a".repeat(800), nativeExpected: true },
  { name: "drop-beyond-share", before: "a".repeat(1000), after: "a".repeat(700), nativeExpected: true },
  { name: "drop-within-floor", before: "a".repeat(100), after: "", nativeExpected: true },
  { name: "growth-keeps", before: "short", after: "much longer text now", nativeExpected: true },
  {
    name: "trimmed-comparison",
    before: `  ${"b".repeat(500)}  `,
    after: `${"b".repeat(400)}\n`,
    nativeExpected: true,
  },
  { name: "nonascii-fallback", before: "café skill text", after: "cafe skill text", nativeExpected: false },
];

for (const entry of keepsCases) {
  process.env.OPENBOT_SKILL_LEARNING_DISABLED = "1";
  const expected = revisionKeepsSkill(source(entry.before), entry.after);
  delete process.env.OPENBOT_SKILL_LEARNING_DISABLED;
  const native = revisionKeepsSkillNative(entry.before, entry.after, 200, 10, 0.25);
  record(
    `keeps:${entry.name}`,
    revisionKeepsSkill(source(entry.before), entry.after) === expected &&
      (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

record(
  "skill-writer-prompt",
  skillWriterPromptNative({
    hasCurrent: false,
    lessonName: "Deploys",
    profileJson: "{}",
    lessonJson: '"lesson"',
    stepsJson: "[]",
    chatJson: "[]",
    currentJson: null,
    descriptionLimit: 500,
    instructionsLimit: 12000,
  })?.startsWith(
    'You keep the skills of the agent in this profile. A review of the chat below found a lesson for a new skill "Deploys". Write the skill. You cannot use tools here.\n',
  ) === true &&
    skillWriterPromptNative({
      hasCurrent: true,
      lessonName: "Deploys",
      profileJson: "{}",
      lessonJson: '"lesson"',
      stepsJson: "[]",
      chatJson: "[]",
      currentJson: "{}",
      descriptionLimit: 500,
      instructionsLimit: 12000,
    })?.includes("<current_skill>\n{}\n</current_skill>") === true,
  true,
);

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
  throw new Error(`${report.failed} skill learning case(s) differ. See ${join(outDir, "report.json")}`);
}
