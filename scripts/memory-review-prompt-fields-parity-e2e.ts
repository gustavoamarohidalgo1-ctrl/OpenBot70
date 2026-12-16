import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isLocalLibrarySkill } from "@openbot/contracts/ipc";
import {
  type MemoryReviewPromptFields,
  type MemoryReviewPromptFieldsInput,
  memoryReviewPromptFieldsNative,
} from "../src/backend/agent/memory-review-prompt-native";
import { promptJson } from "../src/backend/agent/side-question";

const EARLIER_SUGGESTION_LIMIT = 5;
function memoryReviewPromptFields(input: MemoryReviewPromptFieldsInput): MemoryReviewPromptFields {
  return {
    profileJson: promptJson({
      name: input.agentName,
      title: input.agentTitle.trim() || "General assistant",
      description: input.agentDescription.trim() || "No additional description configured.",
    }),
    memoriesJson: promptJson({
      count: input.memoriesTotal,
      limit: input.memoryLimit,
      essentialBytes: input.essentialBytes,
      essentialBudgetBytes: input.essentialBudgetBytes,
      notShown: input.memoriesTotal - input.shown.length,
      memories: input.shown.map((entry) => ({
        id: entry.id,
        text: entry.text,
        origin: entry.origin,
        ...(entry.site ? { site: entry.site } : {}),
        inclusion: entry.inclusion,
        userControlled: entry.userControlled,
      })),
    }),
    skillsJson: input.skills
      ? promptJson(
          input.skills.map((skill) => ({
            id: skill.skillId,
            name: skill.name,
            description: skill.description?.slice(0, input.descriptionMax) ?? "",
            canUpdate: isLocalLibrarySkill(skill.skillId),
          })),
        )
      : "",
    earlierJson: input.earlier ? promptJson(input.earlier.slice(-EARLIER_SUGGESTION_LIMIT)) : "",
  };
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "memory-review-prompt-fields-parity-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const base: MemoryReviewPromptFieldsInput = {
  agentName: "Ada",
  agentTitle: "Helper",
  agentDescription: "Writes code.",
  memoriesTotal: 3,
  memoryLimit: 50,
  essentialBytes: 120,
  essentialBudgetBytes: 4096,
  shown: [
    {
      id: "m1",
      text: "Prefers short answers.",
      origin: "agent",
      site: null,
      inclusion: "essential",
      userControlled: false,
    },
    {
      id: "m2",
      text: "Uses x.com for news.",
      origin: "agent",
      site: "x.com",
      inclusion: "searchable",
      userControlled: true,
    },
    { id: "m3", text: "Empty site.", origin: "manual", site: "", inclusion: "searchable", userControlled: false },
  ],
  skills: null,
  descriptionMax: 1024,
  earlier: null,
};

const localId = `local-skill-${"0123456789abcdef0123456789abcdef1234"}`;
const cases: {
  readonly name: string;
  readonly input: MemoryReviewPromptFieldsInput;
  readonly expectNative: boolean;
}[] = [
  { name: "basic", input: base, expectNative: true },
  {
    name: "trim-defaults",
    input: { ...base, agentTitle: "  ", agentDescription: "\uFEFF", shown: [] },
    expectNative: true,
  },
  {
    name: "unicode-and-controls",
    input: {
      ...base,
      agentName: "Zoë 🚀",
      shown: [
        {
          id: "m9",
          text: 'Quote "x" backslash \\ <tag> tab\t ctrl end',
          origin: "agent",
          site: "exämple.example",
          inclusion: "searchable",
          userControlled: false,
        },
      ],
    },
    expectNative: true,
  },
  {
    name: "skills-local-and-slice",
    input: {
      ...base,
      descriptionMax: 8,
      skills: [
        { skillId: localId, name: "Local", description: "0123456789ABC" },
        { skillId: "catalog-skill", name: "Catalog", description: null },
        { skillId: "local-skill-short", name: "Short", description: "snowman ☃☃☃☃☃" },
      ],
      earlier: [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }, { n: 6 }, { n: 7 }],
    },
    expectNative: true,
  },
  {
    name: "earlier-empty-and-skills-empty",
    input: { ...base, skills: [], earlier: [] },
    expectNative: true,
  },
  {
    name: "surrogate-boundary",
    input: {
      ...base,
      descriptionMax: 2,
      skills: [{ skillId: "catalog-skill", name: "Emoji", description: "a😀b" }],
    },
    expectNative: false,
  },
];

const results: CaseResult[] = cases.map((entry) => {
  const expected = memoryReviewPromptFields(entry.input);
  const native = memoryReviewPromptFieldsNative(entry.input);
  const pass = entry.expectNative
    ? native !== undefined && JSON.stringify(native) === JSON.stringify(expected)
    : native === undefined;
  return { name: entry.name, pass, nativeUsed: native !== undefined };
});
const failed = results.filter((entry) => !entry.pass);
const report = {
  total: results.length,
  failed: failed.length,
  nativeUsed: results.filter((entry) => entry.nativeUsed).length,
  cases: results,
};
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
process.exit(failed.length > 0 ? 1 : 0);
