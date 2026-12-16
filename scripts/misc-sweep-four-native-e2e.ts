import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as channelAgentToolsOps } from "../src/backend/agent/channel-agent-tools-native";
import { elicitationFieldResultNative } from "../src/backend/agent/prompts-native";
import { turnMessageFieldsNative } from "../src/backend/agent/turn-lifecycle-native";
import { keptRoutineMessageNative, routineDecisionNative } from "../src/backend/provider-history-import-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-four-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(
  results,
  "turn-message-fields",
  parsed(
    turnMessageFieldsNative({
      author: "assistant",
      turnId: "t1",
      itemType: "commentary",
      text: "hello",
      status: "done",
      attachments: [{}],
      questionPrompt: { id: "q1" },
    }),
  ),
  {
    author: "assistant",
    turnId: "t1",
    itemType: "commentary",
    text: "hello",
    status: "done",
    hasAttachments: true,
    hasImage: false,
    hasVideo: false,
    hasQuestionPrompt: true,
    hasUiBlock: false,
    hasLetterNumber: false,
    isFiller: false,
  },
);
push(
  results,
  "elicitation-accept",
  parsed(
    elicitationFieldResultNative({
      entries: [
        { id: "color", value: "red" },
        { id: "size", value: 3 },
      ],
      required: ["color"],
    }),
  ),
  { action: "accept", content: { color: "red", size: 3 }, _meta: null },
);
push(
  results,
  "elicitation-decline",
  parsed(elicitationFieldResultNative({ entries: [{ id: "color", value: "red" }], required: ["size"] })),
  { action: "decline", content: null, _meta: null },
);
push(
  results,
  "channel-result",
  channelAgentToolsOps.channelResultNative(
    {
      id: "ch1",
      name: "team",
      title: "Team",
      instructions: "be nice",
      members: [{ agentId: "a1" }, { agentId: "a2" }],
      leadAgentId: "a1",
      isolated: true,
      icon: "star",
      imageUrl: "https://example.com/i.png",
      archived: false,
    },
    [
      ["a1", "Ada"],
      ["a2", "Ben"],
    ],
  ),
  {
    id: "ch1",
    name: "team",
    title: "Team",
    instructions: "be nice",
    members: [
      { agentId: "a1", name: "Ada" },
      { agentId: "a2", name: "Ben" },
    ],
    leadAgentId: "a1",
    isolated: true,
    icon: "star",
    hasImage: true,
    archived: false,
  },
);

push(
  results,
  "routine-decision-none",
  routineDecisionNative({
    routine: false,
    needsNoUpdate: false,
    noUpdateCalled: false,
    failureReported: false,
    imageGenerated: false,
    requestsOnly: true,
    replied: true,
    filler: false,
    reported: false,
    markers: 0,
    storedReport: false,
  }),
  "none",
);
push(
  results,
  "routine-decision-image",
  routineDecisionNative({
    routine: true,
    needsNoUpdate: false,
    noUpdateCalled: true,
    failureReported: false,
    imageGenerated: true,
    requestsOnly: true,
    replied: false,
    filler: false,
    reported: false,
    markers: 0,
    storedReport: false,
  }),
  "image",
);
push(
  results,
  "routine-decision-quiet-markers",
  routineDecisionNative({
    routine: true,
    needsNoUpdate: false,
    noUpdateCalled: false,
    failureReported: false,
    imageGenerated: false,
    requestsOnly: false,
    replied: false,
    filler: false,
    reported: false,
    markers: 2,
    storedReport: false,
  }),
  "quiet",
);
push(
  results,
  "kept-routine-drop",
  keptRoutineMessageNative({
    routine: "replied",
    authorAssistant: true,
    isTextAnswer: true,
    isFiller: true,
    keptOrNarration: false,
    isCommentary: false,
    isNoUpdate: false,
  }),
  "drop",
);
push(
  results,
  "kept-routine-quiet",
  keptRoutineMessageNative({
    routine: "quiet",
    authorAssistant: true,
    isTextAnswer: true,
    isFiller: false,
    keptOrNarration: true,
    isCommentary: false,
    isNoUpdate: false,
  }),
  "quiet",
);
push(
  results,
  "kept-routine-user",
  keptRoutineMessageNative({
    routine: "quiet",
    authorAssistant: false,
    isTextAnswer: false,
    isFiller: false,
    keptOrNarration: false,
    isCommentary: false,
    isNoUpdate: true,
  }),
  "keep",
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
  throw new Error(`${report.failed} misc sweep four case(s) differ. See ${join(outDir, "report.json")}`);
}
