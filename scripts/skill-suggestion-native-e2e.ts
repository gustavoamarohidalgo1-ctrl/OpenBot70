import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationMessage, ConversationTraceStep } from "@openbot/contracts/ipc";
import { isContextResetMarker, skillConversationEventItemType } from "@openbot/contracts/ipc";
import {
  pendingSkillSuggestionNote,
  reviewedChat,
  skillSuggestionMessages,
  skillSuggestionSaved,
  workSteps,
} from "../src/backend/agent/skill-suggestion";
import {
  clearBeforeIndexNative,
  clearedChatBlocksNative,
  clearedChatBoundsNative,
  pendingSuggestionScanNative,
  skillDetailNative,
  skillSuggestionMessagesNative,
  skillSuggestionNoteTextNative,
  skillSuggestionSavedNative,
  skillSummaryNative,
  workStepsNative,
} from "../src/backend/agent/skill-suggestion-native";

import { nativeAdapter } from "../src/backend/native-request";

const reviewedChatAdapter = nativeAdapter("agent/skill-suggestion").api;
const outDir = join(import.meta.dir, "..", ".openbot-build", "skill-suggestion-native-e2e");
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

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const SKILL_ID = "local-skill-123e4567-e89b-42d3-a456-426614174000";
let counter = 0;
function msg(extra: Partial<ConversationMessage> = {}): ConversationMessage {
  counter += 1;
  return {
    id: `m${counter}`,
    author: "assistant",
    text: "text",
    createdAt: "2026-12-01T00:00:00.000Z",
    status: "completed",
    ...extra,
  };
}

function suggestionCreate(name = "Cooking"): ConversationMessage {
  return msg({
    author: "system",
    source: "system",
    itemType: "skill-suggestion:create",
    skillSuggestion: { name },
    text: "Save this as a skill?",
  });
}

function suggestionUpdate(): ConversationMessage {
  return msg({
    author: "system",
    source: "system",
    itemType: `skill-suggestion:update:${SKILL_ID}`,
    skillSuggestion: { name: "Cooking" },
    text: "Update this skill?",
  });
}

function skillEvent(
  action: "created" | "revised" | "installed",
  skillId: string,
  skillName: string,
): ConversationMessage {
  return msg({
    author: "system",
    source: "system",
    itemType: skillConversationEventItemType({ action, skillId, revision: 1 }),
    text: skillName,
  });
}

function resetMarker(): ConversationMessage {
  return msg({ author: "system", source: "system", itemType: "context-reset" });
}

const filterMessages: ConversationMessage[] = [
  msg({ author: "user", text: "hello" }),
  suggestionCreate(),
  msg({ author: "system", source: "system", text: "plain system" }),
  suggestionUpdate(),
];
process.env.OPENBOT_SKILL_SUGGESTION_DISABLED = "1";
const filterExpected = skillSuggestionMessages(filterMessages);
delete process.env.OPENBOT_SKILL_SUGGESTION_DISABLED;
const filterNative = skillSuggestionMessagesNative(filterMessages);
record(
  "messages:filter",
  same(skillSuggestionMessages(filterMessages), filterExpected) && same(filterNative, filterExpected),
  filterNative !== undefined,
);

interface SavedCase {
  readonly name: string;
  readonly messages: ConversationMessage[];
  readonly index: number;
  readonly nativeExpected: boolean;
}

const savedCases: SavedCase[] = [
  {
    name: "update-by-skill-id",
    messages: [suggestionUpdate(), skillEvent("revised", SKILL_ID, "Cooking")],
    index: 0,
    nativeExpected: true,
  },
  {
    name: "update-other-skill",
    messages: [
      suggestionUpdate(),
      skillEvent("revised", "local-skill-123e4567-e89b-42d3-a456-426614174001", "Cooking"),
    ],
    index: 0,
    nativeExpected: true,
  },
  {
    name: "create-first-answer",
    messages: [suggestionCreate(), msg({ author: "user", text: "yes" }), skillEvent("created", SKILL_ID, "Other")],
    index: 0,
    nativeExpected: true,
  },
  {
    name: "create-second-answer-name-match",
    messages: [
      suggestionCreate("Cooking"),
      msg({ author: "user", text: "hmm" }),
      msg({ author: "user", text: "yes" }),
      skillEvent("created", SKILL_ID, "  cooking "),
    ],
    index: 0,
    nativeExpected: true,
  },
  {
    name: "create-no-match",
    messages: [
      suggestionCreate("Cooking"),
      msg({ author: "user", text: "hmm" }),
      msg({ author: "user", text: "yes" }),
      skillEvent("created", SKILL_ID, "Baking"),
    ],
    index: 0,
    nativeExpected: true,
  },
  {
    name: "create-revised-not-created",
    messages: [suggestionCreate(), skillEvent("revised", SKILL_ID, "Cooking")],
    index: 0,
    nativeExpected: true,
  },
  {
    name: "no-target",
    messages: [msg({ author: "user", text: "hi" }), skillEvent("created", SKILL_ID, "Cooking")],
    index: 0,
    nativeExpected: true,
  },
  {
    name: "index-out-of-range",
    messages: [suggestionCreate()],
    index: 5,
    nativeExpected: true,
  },
  {
    name: "nonascii-name-fallback",
    messages: [suggestionCreate("Café cooking"), skillEvent("created", SKILL_ID, "Café cooking")],
    index: 0,
    nativeExpected: false,
  },
];

for (const entry of savedCases) {
  process.env.OPENBOT_SKILL_SUGGESTION_DISABLED = "1";
  const expected = skillSuggestionSaved(entry.messages, entry.index);
  delete process.env.OPENBOT_SKILL_SUGGESTION_DISABLED;
  const native = skillSuggestionSavedNative(entry.messages, entry.index);
  record(
    `saved:${entry.name}`,
    skillSuggestionSaved(entry.messages, entry.index) === expected &&
      (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

function traceStep(extra: Partial<ConversationTraceStep>): ConversationTraceStep {
  counter += 1;
  return {
    id: `step-${counter}`,
    kind: "tool",
    startedAt: "2026-12-01T00:00:00.000Z",
    endedAt: null,
    ...extra,
  };
}

function tracedMessage(steps: ConversationTraceStep[]): ConversationMessage {
  return msg({
    trace: { startedAt: "2026-12-01T00:00:00.000Z", endedAt: null, steps },
  });
}

const manySteps: ConversationTraceStep[] = [];
for (let index = 0; index < 100; index += 1) {
  manySteps.push(
    traceStep({
      command: `cmd-${index}`,
      ...(index === 10 || index === 50 ? { failed: true as const, error: `err-${index}` } : {}),
    }),
  );
}

interface StepsCase {
  readonly name: string;
  readonly messages: ConversationMessage[];
  readonly nativeExpected: boolean;
}

const stepsCases: StepsCase[] = [
  {
    name: "basic-steps",
    messages: [
      tracedMessage([
        traceStep({ command: "ls -la", text: "ignored" }),
        traceStep({ text: "  read file  " }),
        traceStep({ kind: "message", text: "not a tool" }),
        traceStep({ command: "   " }),
      ]),
    ],
    nativeExpected: true,
  },
  {
    name: "empty-command-beats-text",
    messages: [tracedMessage([traceStep({ command: "", text: "fallback text" })])],
    nativeExpected: true,
  },
  {
    name: "failed-and-error",
    messages: [tracedMessage([traceStep({ command: "make", failed: true, error: "boom" })])],
    nativeExpected: true,
  },
  {
    name: "long-step-sliced",
    messages: [tracedMessage([traceStep({ command: "c".repeat(400), error: "e".repeat(400) })])],
    nativeExpected: true,
  },
  { name: "cap-with-failed-priority", messages: [tracedMessage(manySteps)], nativeExpected: true },
  { name: "no-traces", messages: [msg({ text: "plain" })], nativeExpected: true },
  {
    name: "nonascii-fallback",
    messages: [tracedMessage([traceStep({ command: "echo café" })])],
    nativeExpected: false,
  },
];

for (const entry of stepsCases) {
  process.env.OPENBOT_SKILL_SUGGESTION_DISABLED = "1";
  const expected = workSteps(entry.messages);
  delete process.env.OPENBOT_SKILL_SUGGESTION_DISABLED;
  const native = workStepsNative(entry.messages);
  record(
    `steps:${entry.name}`,
    same(workSteps(entry.messages), expected) && (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

interface ReviewedCase {
  readonly name: string;
  readonly messages: ConversationMessage[];
  readonly index: number;
  readonly expectedIndices: number[];
  readonly nativeExpected: boolean;
}

const reviewedCases: ReviewedCase[] = [
  {
    name: "same-turn-filtered",
    expectedIndices: [0],
    index: 3,
    messages: [
      msg({ author: "user", text: "a", turnId: "t0" }),
      msg({ author: "assistant", text: "b", turnId: "t1" }),
      msg({ author: "user", text: "c", turnId: "t1" }),
      { ...suggestionCreate(), turnId: "t1" },
    ],
    nativeExpected: true,
  },
  {
    name: "suggestion-without-turn",
    expectedIndices: [0, 1, 2],
    index: 3,
    messages: [
      msg({ author: "user", text: "a", turnId: "t0" }),
      msg({ author: "assistant", text: "b", turnId: "t1" }),
      msg({ author: "user", text: "c", turnId: "t1" }),
      suggestionCreate(),
    ],
    nativeExpected: true,
  },
  {
    name: "no-turn-filter",
    expectedIndices: [0, 1],
    index: 2,
    messages: [msg({ author: "user", text: "a" }), msg({ author: "assistant", text: "b" }), suggestionCreate()],
    nativeExpected: true,
  },
  {
    name: "reset-marker-stops",
    expectedIndices: [2],
    index: 3,
    messages: [
      msg({ author: "user", text: "before", turnId: "t0" }),
      resetMarker(),
      msg({ author: "user", text: "after", turnId: "t0" }),
      suggestionCreate(),
    ],
    nativeExpected: true,
  },
  {
    name: "cleared-chat-returned",
    expectedIndices: [2, 3],
    index: 4,
    messages: [
      msg({ author: "user", text: "old", turnId: "t9" }),
      resetMarker(),
      msg({ author: "user", text: "kept one", turnId: "t1" }),
      msg({ author: "assistant", text: "kept two", turnId: "t1" }),
      suggestionCreate(),
    ],
    nativeExpected: true,
  },
  {
    name: "system-before-suggestion",
    expectedIndices: [0, 1],
    index: 2,
    messages: [
      msg({ author: "user", text: "before", turnId: "t0" }),
      msg({ author: "system", source: "system", text: "note" }),
      suggestionCreate(),
    ],
    nativeExpected: true,
  },
  { name: "empty-messages", expectedIndices: [], index: 0, messages: [], nativeExpected: true },
  {
    name: "nonascii-fallback",
    expectedIndices: [0],
    index: 1,
    messages: [msg({ author: "user", text: "plain", turnId: "café-turn" }), suggestionCreate()],
    nativeExpected: false,
  },
];

for (const entry of reviewedCases) {
  process.env.OPENBOT_SKILL_SUGGESTION_DISABLED = "1";
  const expected = entry.expectedIndices.map((index) => entry.messages[index]);
  const disabled = reviewedChat(entry.messages, entry.index);
  delete process.env.OPENBOT_SKILL_SUGGESTION_DISABLED;
  const native = reviewedChatAdapter.reviewedChat(
    entry.index,
    entry.messages.map((message) => message.author),
    entry.messages.map(isContextResetMarker),
    entry.messages.map((message) => message.turnId ?? null),
  );
  record(
    `reviewed:${entry.name}`,
    same(disabled, expected) &&
      same(reviewedChat(entry.messages, entry.index), expected) &&
      (entry.nativeExpected ? same(native, entry.expectedIndices) : native === undefined),
    native !== undefined,
  );
}

record(
  "skill-summary",
  JSON.stringify(
    skillSummaryNative({
      id: "s1",
      slug: "my-skill",
      name: "My Skill",
      description: "Does things.",
      version: 3,
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
  ) ===
    '{"id":"s1","slug":"my-skill","name":"My Skill","description":"Does things.","version":3,"updatedAt":"2026-01-01T00:00:00.000Z"}',
  true,
);
record(
  "skill-detail",
  JSON.stringify(
    skillDetailNative({
      id: "s1",
      slug: "my-skill",
      name: "My Skill",
      description: "Does things.",
      version: 3,
      updatedAt: "2026-01-01T00:00:00.000Z",
      files: ["SKILL.md", "scripts/run.sh"],
      instructions: "Do the thing.",
      examplePrompt: "Try it",
    }),
  ) ===
    '{"id":"s1","slug":"my-skill","name":"My Skill","description":"Does things.","version":3,"updatedAt":"2026-01-01T00:00:00.000Z","files":["SKILL.md","scripts/run.sh"],"instructions":"Do the thing.","examplePrompt":"Try it"}' &&
    !(
      "examplePrompt" in
      (skillDetailNative({
        id: "s1",
        slug: "my-skill",
        name: "My Skill",
        description: "Does things.",
        version: 3,
        updatedAt: "2026-01-01T00:00:00.000Z",
        files: [],
        instructions: "Do the thing.",
      }) ?? {})
    ),
  true,
);

const failed = results.filter((entry) => !entry.pass);
record(
  "pending-scan-and-bounds",
  JSON.stringify(
    pendingSuggestionScanNative(
      [
        { present: true, id: "m1", authorUser: true, isReset: false, hasTarget: false, saved: false },
        { present: true, id: "m2", authorUser: false, isReset: true, hasTarget: false, saved: false },
        { present: true, id: "m3", authorUser: false, isReset: false, hasTarget: true, saved: false },
      ],
      "delivery-1",
    ),
  ) === '{"kind":"found","index":2,"clearedAt":1}' &&
    clearBeforeIndexNative(
      [
        { present: true, isReset: true, authorSystem: false },
        { present: true, isReset: false, authorSystem: true },
      ],
      2,
    ) === 0 &&
    clearBeforeIndexNative([{ present: true, isReset: false, authorSystem: false }], 1) === null &&
    JSON.stringify(clearedChatBoundsNative([false, true, true, false, false], 3)) === '{"start":1,"end":3}',
  true,
);
record(
  "cleared-blocks-and-note-text",
  JSON.stringify(clearedChatBlocksNative({ transcript: "TRANSCRIPT", hasSteps: true, stepsJson: "[]" })) ===
    JSON.stringify([
      "The user started a new chat after it, so you no longer have the chat that the review read. Here it is:",
      "<reviewed_chat>",
      "TRANSCRIPT",
      "</reviewed_chat>",
      "<reviewed_work_steps>",
      "[]",
      "</reviewed_work_steps>",
    ]) &&
    skillSuggestionNoteTextNative({
      action: "create",
      skillId: null,
      question: "Save this skill?",
      chat: [],
    })?.includes("--- suggestion ---\nSave this skill?\n--- end suggestion ---") === true,
  true,
);
const pendingMessages: ConversationMessage[] = [
  { id: "u1", author: "user", text: "hello", createdAt: "2026-01-01T00:00:00.000Z", status: "completed" },
  {
    id: "s1",
    turnId: "t1",
    author: "system",
    source: "system",
    text: "Save a skill for this?",
    createdAt: "2026-01-01T00:01:00.000Z",
    status: "completed",
    itemType: "skill-suggestion:create",
    skillSuggestion: { name: "Greeting" },
  },
];
const pendingDelivery: Parameters<typeof pendingSkillSuggestionNote>[0] = { id: "u2", sender: { kind: "user" } };
process.env.OPENBOT_SKILL_SUGGESTION_DISABLED = "1";
const pendingExpected = pendingSkillSuggestionNote(pendingDelivery, pendingMessages, "Agent");
delete process.env.OPENBOT_SKILL_SUGGESTION_DISABLED;
const pendingNative = pendingSkillSuggestionNote(pendingDelivery, pendingMessages, "Agent");
process.env.OPENBOT_SKILL_SUGGESTION_DISABLED = "1";
const pendingFallback = pendingSkillSuggestionNote(pendingDelivery, pendingMessages, "Agent");
delete process.env.OPENBOT_SKILL_SUGGESTION_DISABLED;
record(
  "pending-suggestion-note",
  pendingNative === pendingExpected && pendingFallback === pendingExpected && pendingNative !== null,
  true,
);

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
  throw new Error(`${report.failed} skill suggestion case(s) differ. See ${join(outDir, "report.json")}`);
}
