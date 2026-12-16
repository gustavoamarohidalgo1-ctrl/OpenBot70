import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationMessage, ConversationSnapshot, ConversationTurnTrace } from "@openbot/contracts/ipc";
import {
  dropNoUpdateAnswers,
  isFillerAnswer,
  isNoUpdateAnswer,
  isNoUpdateMarkerText,
  isTextAnswer,
  mayBecomeNoUpdateAnswer,
  quietRunStepsMessage,
  settleQuietChannelTurn,
  settleQuietRoutineTurn,
  writesNoAnswer,
} from "../src/backend/agent/routine-quiet-runs";
import { createNativeRequest, type NativeRecord } from "../src/backend/native-request";
import {
  dropNoUpdateAnswersNative,
  isFillerAnswerNative,
  isNoUpdateAnswerNative,
  isTextAnswerNative,
  mayBecomeNoUpdateAnswerNative,
  quietRunStepsMessageNative,
  settleQuietChannelTurnNative,
  settleQuietRoutineTurnNative,
  writesNoAnswerNative,
} from "../src/backend/routine-quiet-native";

type MessageFields = NativeRecord<"MessageFields">;
type QuietRequest = NativeRecord<"QuietRequest", [MessageFields]>;
const requestQuiet = createNativeRequest("openbot_routine_quiet", "ascii");

function fieldsOf(message: ConversationMessage): MessageFields {
  return {
    id: message.id,
    turnId: message.turnId ?? null,
    author: message.author,
    itemType: message.itemType ?? null,
    text: message.text,
    status: message.status,
    hasAttachments: Boolean(message.attachments?.length),
    hasImage: Boolean(message.imageGeneration),
    hasVideo: Boolean(message.videoGeneration),
  };
}
function quietAnswer(request: QuietRequest): boolean {
  const decision = requestQuiet.decode("quietAnswerDecision", request);
  if (!decision) throw new Error();
  return decision.value;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "routine-quiet-native-e2e");
mkdirSync(outDir, { recursive: true });

function at(second: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
}

function msg(overrides: Partial<ConversationMessage>): ConversationMessage {
  return {
    id: "m1",
    author: "assistant",
    text: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    status: "completed",
    ...overrides,
  };
}

function snapshot(messages: ConversationMessage[]): ConversationSnapshot {
  return { agentId: "agent-1", threadId: "thread-1", activeTurnId: null, revision: 0, messages };
}

const attachment: ConversationMessage["attachments"] = [
  { id: "a1", name: "f.txt", size: 3, kind: "file", mimeType: "text/plain", previewKind: "text", previewUrl: null },
];

interface SettleCase {
  readonly name: string;
  readonly make: () => ConversationMessage[];
  readonly run: (snap: ConversationSnapshot, fn: "ts" | "native" | "fallback") => boolean;
}

const cases: SettleCase[] = [
  {
    name: "routine-marker-only",
    make: () => [msg({ id: "1", turnId: "t1", text: "[[no-update]]" })],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, undefined)
        : settleQuietRoutineTurnNative(snap, "t1", false, undefined),
  },
  {
    name: "routine-marker-plus-reported",
    make: () => [
      msg({ id: "1", turnId: "t1", text: "[[no-update]]" }),
      msg({ id: "2", turnId: "t1", text: "Real answer." }),
    ],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, undefined)
        : settleQuietRoutineTurnNative(snap, "t1", false, undefined),
  },
  {
    name: "routine-called-nonmarker",
    make: () => [msg({ id: "1", turnId: "t1", text: "Looking into it" })],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", true, undefined)
        : settleQuietRoutineTurnNative(snap, "t1", true, undefined),
  },
  {
    name: "routine-narration-codex",
    make: () => [
      msg({ id: "msg_abc123", turnId: "t1", itemType: "commentary", text: "Working on it" }),
      msg({ id: "2", turnId: "t1", text: "[[no-update]]" }),
    ],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, "codex")
        : settleQuietRoutineTurnNative(snap, "t1", false, "codex"),
  },
  {
    name: "routine-narration-wrong-provider",
    make: () => [
      msg({ id: "msg_abc123", turnId: "t1", itemType: "commentary", text: "Working on it" }),
      msg({ id: "2", turnId: "t1", text: "[[no-update]]" }),
    ],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, "claude")
        : settleQuietRoutineTurnNative(snap, "t1", false, "claude"),
  },
  {
    name: "routine-narration-duplicate",
    make: () => [
      msg({ id: "a:assistant:1", turnId: "t1", itemType: "commentary", text: "Working on it" }),
      msg({ id: "b:assistant:2", turnId: "t1", itemType: "commentary", text: "Working on it" }),
      msg({ id: "3", turnId: "t1", text: "[[no-update]]" }),
    ],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, "claude")
        : settleQuietRoutineTurnNative(snap, "t1", false, "claude"),
  },
  {
    name: "routine-question-reported",
    make: () => [
      msg({ id: "1", turnId: "t1", itemType: "question_prompt", text: "Continue?" }),
      msg({ id: "2", turnId: "t1", text: "[[no-update]]" }),
    ],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, undefined)
        : settleQuietRoutineTurnNative(snap, "t1", false, undefined),
  },
  {
    name: "routine-attachment-reported",
    make: () => [
      msg({ id: "1", turnId: "t1", text: "See file", attachments: attachment }),
      msg({ id: "2", turnId: "t1", text: "[[no-update]]" }),
    ],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, undefined)
        : settleQuietRoutineTurnNative(snap, "t1", false, undefined),
  },
  {
    name: "routine-other-turn-untouched",
    make: () => [
      msg({ id: "1", turnId: "t2", text: "[[no-update]]" }),
      msg({ id: "2", turnId: "t1", text: "[[no-update]]" }),
    ],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, undefined)
        : settleQuietRoutineTurnNative(snap, "t1", false, undefined),
  },
  {
    name: "routine-user-message-ignored",
    make: () => [
      msg({ id: "1", turnId: "t1", author: "user", text: "hi" }),
      msg({ id: "2", turnId: "t1", text: "[[no-update]]" }),
    ],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, undefined)
        : settleQuietRoutineTurnNative(snap, "t1", false, undefined),
  },
  {
    name: "routine-filler-no-call",
    make: () => [msg({ id: "1", turnId: "t1", text: "No output." })],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, undefined)
        : settleQuietRoutineTurnNative(snap, "t1", false, undefined),
  },
  {
    name: "routine-silent-marker",
    make: () => [msg({ id: "1", turnId: "t1", text: "[SILENT]" })],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, undefined)
        : settleQuietRoutineTurnNative(snap, "t1", false, undefined),
  },
  {
    name: "routine-commentary-marker",
    make: () => [
      msg({ id: "a:assistant:1", turnId: "t1", itemType: "commentary", text: "[[no-update]]" }),
      msg({ id: "2", turnId: "t1", text: "[[no-update]]" }),
    ],
    run: (snap, fn) =>
      fn === "ts"
        ? settleQuietRoutineTurn(snap, "t1", false, "claude")
        : settleQuietRoutineTurnNative(snap, "t1", false, "claude"),
  },
  {
    name: "channel-all-text",
    make: () => [msg({ id: "1", turnId: "t1", text: "One" }), msg({ id: "2", turnId: "t1", text: "Two" })],
    run: (snap, fn) => (fn === "ts" ? settleQuietChannelTurn(snap, "t1") : settleQuietChannelTurnNative(snap, "t1")),
  },
  {
    name: "channel-attachment-blocks",
    make: () => [
      msg({ id: "1", turnId: "t1", text: "One" }),
      msg({ id: "2", turnId: "t1", text: "See", attachments: attachment }),
    ],
    run: (snap, fn) => (fn === "ts" ? settleQuietChannelTurn(snap, "t1") : settleQuietChannelTurnNative(snap, "t1")),
  },
  {
    name: "channel-worknote-plus-text",
    make: () => [
      msg({ id: "1", turnId: "t1", itemType: "commentary", text: "Working" }),
      msg({ id: "2", turnId: "t1", text: "Done" }),
    ],
    run: (snap, fn) => (fn === "ts" ? settleQuietChannelTurn(snap, "t1") : settleQuietChannelTurnNative(snap, "t1")),
  },
  {
    name: "drop-markers-only",
    make: () => [msg({ id: "1", turnId: "t1", text: "[[no-update]]" })],
    run: (snap, fn) => (fn === "ts" ? dropNoUpdateAnswers(snap, "t1") : dropNoUpdateAnswersNative(snap, "t1")),
  },
  {
    name: "drop-marker-plus-real",
    make: () => [msg({ id: "1", turnId: "t1", text: "[[no-update]]" }), msg({ id: "2", turnId: "t1", text: "Real" })],
    run: (snap, fn) => (fn === "ts" ? dropNoUpdateAnswers(snap, "t1") : dropNoUpdateAnswersNative(snap, "t1")),
  },
  {
    name: "drop-no-marker",
    make: () => [msg({ id: "1", turnId: "t1", text: "Real" })],
    run: (snap, fn) => (fn === "ts" ? dropNoUpdateAnswers(snap, "t1") : dropNoUpdateAnswersNative(snap, "t1")),
  },
  {
    name: "writes-marker-only",
    make: () => [msg({ id: "1", turnId: "t1", text: "[[no-update]]" })],
    run: (snap, fn) => (fn === "ts" ? writesNoAnswer(snap, "t1") : writesNoAnswerNative(snap, "t1")),
  },
  {
    name: "writes-real-text",
    make: () => [msg({ id: "1", turnId: "t1", text: "Real" })],
    run: (snap, fn) => (fn === "ts" ? writesNoAnswer(snap, "t1") : writesNoAnswerNative(snap, "t1")),
  },
  {
    name: "writes-worknote-only",
    make: () => [msg({ id: "1", turnId: "t1", itemType: "plan", text: "Planning" })],
    run: (snap, fn) => (fn === "ts" ? writesNoAnswer(snap, "t1") : writesNoAnswerNative(snap, "t1")),
  },
  {
    name: "writes-other-turn-only",
    make: () => [msg({ id: "1", turnId: "t2", text: "Real" })],
    run: (snap, fn) => (fn === "ts" ? writesNoAnswer(snap, "t1") : writesNoAnswerNative(snap, "t1")),
  },
];

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly tsResult: boolean;
  readonly nativeResult: boolean;
  readonly fallbackResult: boolean;
  readonly messagesEqual: boolean;
}

const results: CaseResult[] = [];
for (const entry of cases) {
  const tsSnap = snapshot(entry.make());
  const tsResult = entry.run(tsSnap, "ts");
  const nativeSnap = snapshot(entry.make());
  const nativeResult = entry.run(nativeSnap, "native");
  process.env.OPENBOT_ROUTINE_QUIET_DISABLED = "1";
  const fallbackSnap = snapshot(entry.make());
  const fallbackResult = entry.run(fallbackSnap, "fallback");
  delete process.env.OPENBOT_ROUTINE_QUIET_DISABLED;
  const tsJson = JSON.stringify(tsSnap.messages);
  const messagesEqual =
    tsJson === JSON.stringify(nativeSnap.messages) && tsJson === JSON.stringify(fallbackSnap.messages);
  results.push({
    name: entry.name,
    pass: messagesEqual && tsResult === nativeResult && tsResult === fallbackResult,
    tsResult,
    nativeResult,
    fallbackResult,
    messagesEqual,
  });
}

interface PredicateResult {
  readonly name: string;
  readonly expected: boolean;
  readonly native: boolean;
  readonly fallback: boolean;
  readonly pass: boolean;
}

const predicateResults: PredicateResult[] = [];
function predicate(name: string, expected: boolean, native: boolean, fallback: boolean): void {
  predicateResults.push({ name, expected, native, fallback, pass: expected === native && expected === fallback });
}

const noUpdateTexts = [
  "[[no-update]]",
  "  [[no-update]]  ",
  "[SILENT]",
  "[Silent]",
  "[[no-update]] trailing",
  "",
  "[[no-updat]",
];
for (const text of noUpdateTexts) {
  const expected = isNoUpdateAnswer(text);
  const native = isNoUpdateAnswerNative(text);
  process.env.OPENBOT_ROUTINE_QUIET_DISABLED = "1";
  const fallback = isNoUpdateAnswerNative(text);
  delete process.env.OPENBOT_ROUTINE_QUIET_DISABLED;
  predicate(`isNoUpdateAnswer:${JSON.stringify(text)}`, expected, native, fallback);
}

const mayBecomeTexts = ["", "[[", "[[no-", "[si", "[SILENT", "hello", "[[no-update]]x"];
for (const text of mayBecomeTexts) {
  const expected = mayBecomeNoUpdateAnswer(text);
  const native = mayBecomeNoUpdateAnswerNative(text);
  process.env.OPENBOT_ROUTINE_QUIET_DISABLED = "1";
  const fallback = mayBecomeNoUpdateAnswerNative(text);
  delete process.env.OPENBOT_ROUTINE_QUIET_DISABLED;
  predicate(`mayBecome:${JSON.stringify(text)}`, expected, native, fallback);
}

const fillerTexts = [
  "No output.",
  "*** no reply ***",
  "EMPTY",
  "  no   response  ",
  "no_reply",
  "real answer",
  "No output!",
  "😀 no output 😀",
];
for (const text of fillerTexts) {
  const expected = isFillerAnswer(text);
  const native = isFillerAnswerNative(text);
  process.env.OPENBOT_ROUTINE_QUIET_DISABLED = "1";
  const fallback = isFillerAnswerNative(text);
  delete process.env.OPENBOT_ROUTINE_QUIET_DISABLED;
  predicate(`isFiller:${JSON.stringify(text)}`, expected, native, fallback);
}

const markerMessages = [
  {
    name: "streaming-partial",
    message: msg({ id: "1", turnId: "t1", text: "[[no-", status: "streaming" }),
    expected: true,
  },
  {
    name: "streaming-hello",
    message: msg({ id: "1", turnId: "t1", text: "hello", status: "streaming" }),
    expected: false,
  },
  { name: "completed-marker", message: msg({ id: "1", turnId: "t1", text: "[[no-update]]" }), expected: true },
  {
    name: "user-marker",
    message: msg({ id: "1", turnId: "t1", author: "user", text: "[[no-update]]" }),
    expected: false,
  },
];
for (const entry of markerMessages) {
  const native = quietAnswer({ op: "isNoUpdateMarkerText", message: fieldsOf(entry.message) });
  const actual = isNoUpdateMarkerText(entry.message);
  process.env.OPENBOT_ROUTINE_QUIET_DISABLED = "1";
  const fallback = isNoUpdateMarkerText(entry.message);
  delete process.env.OPENBOT_ROUTINE_QUIET_DISABLED;
  predicate(`markerText:${entry.name}`, entry.expected, native, fallback);
  predicate(`markerText:wired:${entry.name}`, entry.expected, actual, fallback);
}

const textAnswerMessages: Array<{ name: string; message: ConversationMessage }> = [
  { name: "text-plain", message: msg({ id: "1", turnId: "t1", text: "answer" }) },
  { name: "text-commentary", message: msg({ id: "1", turnId: "t1", itemType: "commentary", text: "working" }) },
  { name: "text-plan", message: msg({ id: "1", turnId: "t1", itemType: "plan", text: "planning" }) },
  { name: "text-question", message: msg({ id: "1", turnId: "t1", itemType: "question_prompt", text: "choose" }) },
  {
    name: "text-attachment",
    message: msg({
      id: "1",
      turnId: "t1",
      text: "see file",
      attachments: [
        {
          id: "a1",
          name: "f.txt",
          size: 3,
          kind: "file",
          mimeType: "text/plain",
          previewKind: "text",
          previewUrl: null,
        },
      ],
    }),
  },
  {
    name: "text-image-generation",
    message: msg({
      id: "1",
      turnId: "t1",
      imageGeneration: { prompt: "cat", resolution: "512x512", aspectRatio: "square" },
    }),
  },
];

for (const entry of textAnswerMessages) {
  const expected = isTextAnswer(entry.message);
  const native = isTextAnswerNative(entry.message);
  process.env.OPENBOT_ROUTINE_QUIET_DISABLED = "1";
  const fallback = isTextAnswerNative(entry.message);
  delete process.env.OPENBOT_ROUTINE_QUIET_DISABLED;
  predicate(`isTextAnswer:${entry.name}`, expected, native, fallback);
}

function traceWith(steps: ConversationTurnTrace["steps"]): ConversationTurnTrace {
  return { startedAt: at(1), endedAt: at(9), steps };
}

const stepCases: Array<{ name: string; trace: ConversationTurnTrace; excluded?: string[] }> = [
  {
    name: "steps-tool-present",
    trace: traceWith([
      { id: "s1", kind: "tool", text: "running tests", startedAt: at(2), endedAt: at(3) },
      { id: "s2", kind: "message", text: "done", startedAt: at(4), endedAt: at(5) },
    ]),
  },
  {
    name: "steps-only-excluded",
    trace: traceWith([{ id: "s1", kind: "tool", text: "running tests", startedAt: at(2), endedAt: at(3) }]),
    excluded: ["s1"],
  },
  {
    name: "steps-blank-tool-text",
    trace: traceWith([{ id: "s1", kind: "tool", text: "   ", startedAt: at(2), endedAt: at(3) }]),
  },
  {
    name: "steps-no-tool",
    trace: traceWith([{ id: "s1", kind: "reasoning", text: "thinking", startedAt: at(2), endedAt: at(3) }]),
  },
  { name: "steps-empty", trace: traceWith([]) },
];

const stepResults: Array<{ name: string; pass: boolean }> = [];
for (const entry of stepCases) {
  const excluded = new Set(entry.excluded ?? []);
  const expected = quietRunStepsMessage("t1", entry.trace, excluded);
  const native = quietRunStepsMessageNative("t1", entry.trace, excluded);
  process.env.OPENBOT_ROUTINE_QUIET_DISABLED = "1";
  const fallback = quietRunStepsMessageNative("t1", entry.trace, excluded);
  delete process.env.OPENBOT_ROUTINE_QUIET_DISABLED;
  stepResults.push({
    name: entry.name,
    pass: JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback),
  });
}

const failedSettles = results.filter((entry) => !entry.pass);
const failedPredicates = predicateResults.filter((entry) => !entry.pass);
const failedSteps = stepResults.filter((entry) => !entry.pass);
const report = {
  total: results.length + predicateResults.length + stepResults.length,
  failed: failedSettles.length + failedPredicates.length + failedSteps.length,
  settles: results,
  predicates: predicateResults,
  steps: stepResults,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (report.failed > 0) {
  throw new Error(`${report.failed} routine quiet case(s) differ. See ${join(outDir, "report.json")}`);
}
