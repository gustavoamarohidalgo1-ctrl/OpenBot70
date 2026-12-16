import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  AttachmentSummary,
  ConversationMessage,
  ConversationSnapshot,
  ConversationSubagent,
  ConversationTraceStep,
  ConversationTurnTrace,
  QueueDelivery,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { HANDOFF_START } from "../src/backend/agent/delivery-content";
import { answeredRequestId } from "../src/backend/agent/routine-quiet-runs";
import { threadParamAllNative } from "../src/backend/agent/thread-lifecycle-params-native";
import {
  channelNoteStep,
  commandLine,
  dropEmptyAttempts,
  failedTurnImages,
  isEmptyAttemptText,
  isRefusedGeminiToken,
  isRepeatedWork,
  isReplyAnswer,
  isStreamingDelta,
  isUserReactionCall,
  keepsNarration,
  showsOutput,
  subagentStates,
  teammateReply,
} from "../src/backend/agent/turn-lifecycle";
import type { TurnMessageFields } from "../src/backend/agent/turn-lifecycle-native";
import {
  channelNoteStepNative,
  operations as turnLifecycleOps,
  turnMessageFieldsNative,
} from "../src/backend/agent/turn-lifecycle-native";
import type { DeliveryContext } from "../src/backend/mailbox-store";
import { nativeDocument } from "../src/backend/native-request";
import { getArray, isRecord } from "../src/backend/protocol";
import * as routineNative from "../src/backend/routine-quiet-native";

const NO_RESULT_STEP_LIMIT = 6;

function replaysStartedResult({ delivery, restartedResult, restartedTurnId }: DeliveryContext): boolean {
  const native = turnLifecycleOps.replaysStartedResultNative.from(
    restartedResult === true,
    restartedTurnId !== undefined,
    answeredRequestId(delivery) !== null,
  );
  return native ?? (restartedResult === true && restartedTurnId !== undefined && answeredRequestId(delivery) !== null);
}
function turnMessageFields(message: ConversationMessage | undefined): TurnMessageFields {
  const native = turnMessageFieldsNative(message ?? null);
  const decoded = nativeDocument<TurnMessageFields>("object", native);
  if (decoded !== undefined) return decoded;
  throw new Error("Native operation is unavailable.");
}
function carriesHandoff(item: DynamicRecord): boolean {
  const texts = getArray(item, "content").flatMap((part) => (isRecord(part) && isString(part.text) ? [part.text] : []));
  const native = turnLifecycleOps.carriesHandoffNative(texts);
  return native !== undefined
    ? native
    : getArray(item, "content").some(
        (part) => isRecord(part) && isString(part.text) && part.text.startsWith(HANDOFF_START),
      );
}
function dropPlaceholderAnswers(snapshot: ConversationSnapshot, turnId: string, dropsFillerWords: boolean): void {
  const native = turnLifecycleOps.dropPlaceholderAnswersNative(
    snapshot.messages.map((message) => ({
      ...turnMessageFields(message),
      hasLetterNumber: /[\p{L}\p{N}]/u.test(message.text),
      isFiller: dropsFillerWords && routineNative.isFillerAnswerNative(message.text),
    })),
    turnId,
    dropsFillerWords,
  );
  if (native !== undefined) {
    for (const index of [...native].sort((a, b) => b - a)) snapshot.messages.splice(index, 1);
    return;
  }
  throw new Error("Native operation is unavailable.");
}
function endedTaskReportNote(reason: string | null, fallback: string): string {
  const native = turnLifecycleOps.endedTaskReportNoteNative(reason, fallback);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function hasText(item: { text?: unknown }): boolean {
  const native = threadParamAllNative("isBlankAll", { text: isString(item.text) ? item.text : null });
  if (typeof native === "boolean") return !native;
  return isString(item.text) && item.text.trim() !== "";
}
function isEmptyAnswer(item: { type?: unknown; phase?: unknown; text?: unknown }): boolean {
  const native = turnLifecycleOps.isEmptyAnswerNative({
    type: isString(item.type) ? item.type : null,
    phase: isString(item.phase) ? item.phase : null,
    text: isString(item.text) ? item.text : null,
  });
  return native !== undefined ? native : item.type === "agentMessage" && item.phase !== "commentary" && !hasText(item);
}
function runsCommand(item: DynamicRecord): boolean {
  const native = turnLifecycleOps.runsCommandNative.from(
    isString(item.type) ? item.type : null,
    isString(item.toolKind) ? item.toolKind : null,
  );
  return native !== undefined
    ? native
    : item.type === "commandExecution" || (item.type === "toolCall" && item.toolKind === "execute");
}
const FILE_WRITE_TOOL_KINDS: readonly unknown[] = ["edit", "delete", "move"];
function writesFiles(item: DynamicRecord): boolean {
  const native = turnLifecycleOps.writesFilesNative.from(
    isString(item.type) ? item.type : null,
    isString(item.toolKind) ? item.toolKind : null,
  );
  return native !== undefined
    ? native
    : item.type === "fileChange" || (item.type === "toolCall" && FILE_WRITE_TOOL_KINDS.includes(item.toolKind));
}
function isNoReplyNote(delivery: QueueDelivery): boolean {
  const native = turnLifecycleOps.isNoReplyNoteNative.from(
    delivery.sender.kind,
    delivery.expectsReply === false,
    delivery.replyToMessageId !== null,
    delivery.text,
  );
  return native !== undefined
    ? native
    : delivery.sender.kind === "agent" &&
        delivery.expectsReply === false &&
        delivery.replyToMessageId !== null &&
        delivery.text === NO_REPLY_NOTE;
}

const MODEL_AT_CAPACITY = /\bmodel is at capacity\b/iu;

function modelAtCapacity(error: DynamicRecord | null, details: string | null): boolean {
  const info = error?.codexErrorInfo;
  const native = turnLifecycleOps.modelAtCapacityNative.from(isString(info) ? info : null, details);
  return native !== undefined
    ? native
    : error?.codexErrorInfo === "serverOverloaded" || (details !== null && MODEL_AT_CAPACITY.test(details));
}

function codeModeOpenBotTool(call: unknown): string | null {
  const native = turnLifecycleOps.codeModeOpenBotToolNative(call);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const NO_RESULT_TEXT_LIMIT = 160;

function noResultNote(
  messages: readonly ConversationMessage[],
  turnId: string,
  trace: ConversationTurnTrace | null,
  subagents: readonly ConversationSubagent[] | undefined,
  redact: (text: string) => string,
  withoutEvidence: string | null,
): string {
  const line = (text: string) => redact(text).replace(/\s+/gu, " ").trim().slice(0, NO_RESULT_TEXT_LIMIT);
  const steps = trace?.steps.filter((step) => step.kind === "tool") ?? [];
  const files = messages
    .filter((message) => message.author === "assistant" && message.turnId === turnId)
    .flatMap((message) => message.attachments ?? [])
    .map((file) => line(file.name));
  const running = (subagents ?? []).filter((subagent) => subagent.status === "running");
  const native = turnLifecycleOps.noResultNoteNative({
    stepCount: steps.length,
    failedCount: steps.filter((step) => step.failed).length,
    shownSteps: steps.slice(-NO_RESULT_STEP_LIMIT).map((step) => ({
      line: line(step.command ?? step.text ?? ""),
      endedAtNull: step.endedAt === null,
      failed: step.failed === true,
    })),
    fileLines: files,
    runningTitles: running.map((subagent) => line(subagent.title)),
    withoutEvidence,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "turn-lifecycle-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_TURN_LIFECYCLE_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_TURN_LIFECYCLE_DISABLED;
  const native = run();
  process.env.OPENBOT_TURN_LIFECYCLE_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_TURN_LIFECYCLE_DISABLED;
  results.push({ name, pass: same(expected, native) && same(expected, fallback) });
}

function direct(name: string, run: () => unknown, expected: unknown): void {
  delete process.env.OPENBOT_TURN_LIFECYCLE_DISABLED;
  const native = run();
  results.push({ name, pass: native !== undefined && same(native, expected) });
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

function snapshotOf(messages: ConversationMessage[]): ConversationSnapshot {
  return { agentId: "agent-1", threadId: "thread-1", activeTurnId: null, revision: 0, messages };
}

function attachment(name: string, kind: AttachmentSummary["kind"]): AttachmentSummary {
  return {
    id: `att-${name}`,
    name,
    size: 3,
    kind,
    mimeType: kind === "image" ? "image/png" : "text/plain",
    previewKind: kind === "image" ? "image" : "text",
    previewUrl: null,
  };
}

function queueDelivery(overrides: Partial<QueueDelivery>): QueueDelivery {
  return {
    id: "d1",
    messageId: "msg1",
    recipientAgentId: "agent-2",
    sender: { kind: "agent", agentId: "agent-1" },
    text: "hello",
    attachments: [],
    replyToMessageId: null,
    status: "completed",
    position: null,
    turnId: "t1",
    error: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function deliveryContext(
  sender: QueueDelivery["sender"],
  files: ReadonlyArray<AttachmentSummary & { readonly path: string }>,
): DeliveryContext {
  return { delivery: queueDelivery({ sender }), managedAttachments: [...files] };
}

const NO_REPLY_NOTE = [
  "Status: no reply",
  "Result: OpenBot note, not written by this teammate: the teammate read your message and ended its turn without a reply. Do not send this message again.",
  "Evidence: none",
].join("\n");

compare("capacity-overloaded", () => modelAtCapacity({ codexErrorInfo: "serverOverloaded" }, null));
compare("capacity-phrase", () => modelAtCapacity(null, "the model is at capacity now"));
compare("capacity-phrase-caps", () => modelAtCapacity(null, "MODEL IS AT CAPACITY"));
compare("capacity-phrase-punct", () => modelAtCapacity(null, "Model is at capacity."));
compare("capacity-left-word", () => modelAtCapacity(null, "amodel is at capacity"));
compare("capacity-right-word", () => modelAtCapacity(null, "model is at capacityx"));
compare("capacity-other-info", () => modelAtCapacity({ codexErrorInfo: "other" }, "busy"));
compare("capacity-null", () => modelAtCapacity(null, null));
direct(
  "capacity-direct",
  () => turnLifecycleOps.modelAtCapacityNative({ codexErrorInfo: null, details: "model is at capacity" }),
  true,
);

compare("failed-images-mixed", () =>
  failedTurnImages([
    deliveryContext({ kind: "user" }, [
      { ...attachment("a.png", "image"), path: "/a.png" },
      { ...attachment("b.txt", "file"), path: "/b.txt" },
      { ...attachment("c.png", "image"), path: "/c.png" },
    ]),
    deliveryContext({ kind: "agent", agentId: "x" }, [{ ...attachment("d.png", "image"), path: "/d.png" }]),
    deliveryContext({ kind: "routine", routineId: "r", runId: "run", routineName: "R", scheduledFor: "2026-01-01" }, [
      { ...attachment("e.png", "image"), path: "/e.png" },
    ]),
  ]),
);
compare("failed-images-empty", () => failedTurnImages([]));

compare("handoff-start", () => carriesHandoff({ content: [{ text: "Continue this OpenBot conversation. Go on." }] }));
compare("handoff-second-part", () =>
  carriesHandoff({ content: [{ text: "plain" }, { text: "Continue this OpenBot conversation." }] }),
);
compare("handoff-near-miss", () => carriesHandoff({ content: [{ text: "Continue this OpenBot conversation" }] }));
compare("handoff-mixed-parts", () => carriesHandoff({ content: [{ text: 5 }, "x", {}, null] }));
compare("handoff-empty", () => carriesHandoff({}));
compare("handoff-no-content", () => carriesHandoff({ content: "nope" }));

compare("gemini-refused", () =>
  isRefusedGeminiToken("antigravity", "Request had invalid authentication credentials. See log."),
);
compare("gemini-refused-caps", () =>
  isRefusedGeminiToken("antigravity", "REQUEST HAD INVALID AUTHENTICATION CREDENTIALS"),
);
compare("gemini-other-provider", () => isRefusedGeminiToken("codex", "Request had invalid authentication credentials"));
compare("gemini-no-provider", () => isRefusedGeminiToken(undefined, "Request had invalid authentication credentials"));
compare("gemini-word-suffix", () =>
  isRefusedGeminiToken("antigravity", "Request had invalid authentication credentialsx"),
);
compare("gemini-other-message", () => isRefusedGeminiToken("antigravity", "quota exceeded"));

for (const method of [
  "item/reasoning/summaryTextDelta",
  "item/reasoning/textDelta",
  "item/reasoning/summaryPartAdded",
  "item/agentMessage/delta",
  "item/completed",
  "",
]) {
  compare(`streaming-${method || "empty"}`, () => isStreamingDelta(method));
}
direct("streaming-direct", () => turnLifecycleOps.isStreamingDeltaNative("item/agentMessage/delta"), true);
direct("streaming-direct-miss", () => turnLifecycleOps.isStreamingDeltaNative("item/completed"), false);

compare("teammate-reply", () => teammateReply(queueDelivery({ replyToMessageId: "m9" })));
compare("teammate-reply-null", () => teammateReply(queueDelivery({ replyToMessageId: null })));
compare("teammate-reply-empty", () => teammateReply(queueDelivery({ replyToMessageId: "" })));
compare("teammate-reply-user", () =>
  teammateReply(queueDelivery({ sender: { kind: "user" }, replyToMessageId: "m9" })),
);

compare("no-reply-note-exact", () =>
  isNoReplyNote(queueDelivery({ text: NO_REPLY_NOTE, expectsReply: false, replyToMessageId: "m9" })),
);
compare("no-reply-note-empty-reply-id", () =>
  isNoReplyNote(queueDelivery({ text: NO_REPLY_NOTE, expectsReply: false, replyToMessageId: "" })),
);
compare("no-reply-note-wrong-text", () =>
  isNoReplyNote(queueDelivery({ text: "other", expectsReply: false, replyToMessageId: "m9" })),
);
compare("no-reply-note-expects-reply", () =>
  isNoReplyNote(queueDelivery({ text: NO_REPLY_NOTE, expectsReply: true, replyToMessageId: "m9" })),
);
compare("no-reply-note-null-reply", () =>
  isNoReplyNote(queueDelivery({ text: NO_REPLY_NOTE, expectsReply: false, replyToMessageId: null })),
);
compare("no-reply-note-user", () =>
  isNoReplyNote(
    queueDelivery({ sender: { kind: "user" }, text: NO_REPLY_NOTE, expectsReply: false, replyToMessageId: "m9" }),
  ),
);

compare("repeated-user", () => isRepeatedWork({ type: "userMessage", text: "hi" }));
compare("repeated-reasoning", () => isRepeatedWork({ type: "reasoning", text: "hi" }));
compare("repeated-compaction", () => isRepeatedWork({ type: "contextCompaction" }));
compare("repeated-tool", () => isRepeatedWork({ type: "toolCall" }));
compare("repeated-no-type", () => isRepeatedWork({}));
compare("repeated-agent-text", () => isRepeatedWork({ type: "agentMessage", phase: "final", text: " hi " }));
compare("repeated-agent-commentary", () => isRepeatedWork({ type: "agentMessage", phase: "commentary", text: "hi" }));
compare("repeated-agent-blank", () => isRepeatedWork({ type: "agentMessage", text: "   " }));
compare("repeated-agent-no-text", () => isRepeatedWork({ type: "agentMessage" }));
compare("repeated-agent-failure", () => isRepeatedWork({ type: "agentMessage", text: "hi", failureReport: true }));
compare("repeated-nonstring-text", () => isRepeatedWork({ type: "agentMessage", text: 42 }));

compare("empty-answer-blank", () => isEmptyAnswer({ type: "agentMessage", phase: "final", text: " " }));
compare("empty-answer-commentary", () => isEmptyAnswer({ type: "agentMessage", phase: "commentary", text: "" }));
compare("empty-answer-text", () => isEmptyAnswer({ type: "agentMessage", text: "answer" }));
compare("empty-answer-user", () => isEmptyAnswer({ type: "userMessage", text: "" }));
compare("empty-answer-nonstring", () => isEmptyAnswer({ type: "agentMessage", text: null }));

compare("reply-answer-ok", () => isReplyAnswer(msg({ itemType: "final_answer", status: "completed", text: " done " })));
compare("reply-answer-streaming", () =>
  isReplyAnswer(msg({ itemType: "final_answer", status: "streaming", text: "done" })),
);
compare("reply-answer-commentary", () =>
  isReplyAnswer(msg({ itemType: "commentary", status: "completed", text: "done" })),
);
compare("reply-answer-blank", () => isReplyAnswer(msg({ itemType: "final_answer", status: "completed", text: "  " })));
compare("reply-answer-user", () =>
  isReplyAnswer(msg({ author: "user", itemType: "final_answer", status: "completed", text: "done" })),
);

compare("shows-output-text", () => showsOutput(msg({ author: "system", text: "notice" })));
compare("shows-output-user", () => showsOutput(msg({ author: "user", text: "hello" })));
compare("shows-output-commentary", () => showsOutput(msg({ itemType: "commentary", text: "thinking" })));
compare("shows-output-blank", () => showsOutput(msg({ text: "  " })));
compare("shows-output-attachment", () => showsOutput(msg({ text: "", attachments: [attachment("f.txt", "file")] })));
direct(
  "shows-direct-image",
  () =>
    turnLifecycleOps.showsOutputNative({
      author: "assistant",
      turnId: null,
      itemType: null,
      text: "",
      status: "completed",
      hasAttachments: false,
      hasImage: true,
      hasVideo: false,
      hasQuestionPrompt: false,
      hasUiBlock: false,
      hasLetterNumber: false,
      isFiller: false,
    }),
  true,
);

compare("subagent-states", () =>
  subagentStates([
    {
      id: "a",
      title: "A",
      agentType: null,
      prompt: null,
      status: "running",
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: null,
      steps: [],
      error: null,
    },
    {
      id: "b",
      title: "B",
      agentType: null,
      prompt: null,
      status: "completed",
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: "2026-01-01T00:01:00.000Z",
      steps: [],
      error: null,
    },
  ]),
);
compare("subagent-states-empty", () => subagentStates([]));

compare("ended-note-reason", () => endedTaskReportNote("provider said TOKEN failed", "fallback text"));
compare("ended-note-fallback", () => endedTaskReportNote(null, "The provider gave no reason."));
compare("ended-note-empty-reason", () => endedTaskReportNote("", "fallback text"));
compare("ended-note-long-reason", () => endedTaskReportNote("r".repeat(2500), "fallback"));

const redact = (text: string): string => text.replaceAll("TOKEN", "<redacted>");

function traceStep(id: string, overrides: Partial<ConversationTraceStep>): ConversationTraceStep {
  return {
    id,
    kind: "tool",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:00:01.000Z",
    ...overrides,
  };
}

function traceOf(steps: ConversationTraceStep[]): ConversationTurnTrace {
  return { startedAt: "2026-01-01T00:00:00.000Z", endedAt: null, steps };
}

function subagentOf(id: string, title: string, status: ConversationSubagent["status"]): ConversationSubagent {
  return {
    id,
    title,
    agentType: null,
    prompt: null,
    status,
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: null,
    steps: [],
    error: null,
  };
}

compare("no-result-empty", () => noResultNote([], "t1", null, undefined, redact, null));
compare("no-result-without-evidence", () => noResultNote([], "t1", null, undefined, redact, "fallback note"));
compare("no-result-steps", () =>
  noResultNote(
    [],
    "t1",
    traceOf([
      traceStep("s0", { kind: "reasoning", text: "skip me" }),
      traceStep("s1", { command: "old TOKEN run" }),
      traceStep("s2", { command: "build\n  TOKEN now", failed: true }),
      traceStep("s3", { text: "read file", endedAt: null }),
      traceStep("s4", { command: "", text: "" }),
      traceStep("s5", { command: "x".repeat(200) }),
      traceStep("s6", { command: "test", failed: true }),
      traceStep("s7", { command: "done" }),
    ]),
    undefined,
    redact,
    null,
  ),
);
compare("no-result-files", () =>
  noResultNote(
    [
      msg({
        id: "a1",
        turnId: "t1",
        attachments: Array.from({ length: 5 }, (_, i) => attachment(`f${i} TOKEN\n name`, "file")),
      }),
      msg({
        id: "a2",
        turnId: "t1",
        attachments: Array.from({ length: 4 }, (_, i) => attachment(`g${i}.txt`, "file")),
      }),
      msg({ id: "a3", turnId: "other", attachments: [attachment("skip.txt", "file")] }),
      msg({ id: "a4", author: "user", turnId: "t1", attachments: [attachment("user.txt", "file")] }),
    ],
    "t1",
    null,
    undefined,
    redact,
    null,
  ),
);
compare("no-result-running", () =>
  noResultNote(
    [],
    "t1",
    null,
    [
      subagentOf("r0", "", "running"),
      subagentOf("r1", "TOKEN build", "running"),
      ...Array.from({ length: 6 }, (_, i) => subagentOf(`rx${i}`, `job ${i}`, "running")),
      subagentOf("done", "finished", "completed"),
    ],
    redact,
    null,
  ),
);
compare("no-result-combined", () =>
  noResultNote(
    [msg({ id: "a1", turnId: "t1", attachments: [attachment("out.txt", "file")] })],
    "t1",
    traceOf([traceStep("s1", { command: "run it", failed: true })]),
    [subagentOf("r1", "worker", "running")],
    redact,
    "fallback note",
  ),
);

function placeholderIds(dropsFillerWords: boolean): string[] {
  const snapshot = snapshotOf([
    msg({ id: "p1", itemType: "final_answer", turnId: "t1", text: "!!!" }),
    msg({ id: "p2", itemType: "final_answer", turnId: "t1", text: "123" }),
    msg({ id: "p3", itemType: "final_answer", turnId: "t1", text: "No reply" }),
    msg({ id: "p4", itemType: "commentary", turnId: "t1", text: "!!!" }),
    msg({ id: "p5", itemType: "plan", turnId: "t1", text: "!!!" }),
    msg({ id: "p6", itemType: "subagents", turnId: "t1", text: "!!!" }),
    msg({ id: "p7", itemType: "question_prompt", turnId: "t1", text: "!!!" }),
    msg({ id: "p8", itemType: "final_answer", turnId: "t1", text: "!!!", attachments: [attachment("f.txt", "file")] }),
    msg({ id: "p9", itemType: "final_answer", turnId: "t1", text: "   " }),
    msg({ id: "p10", itemType: "final_answer", turnId: "other", text: "!!!" }),
    msg({ id: "p11", author: "user", itemType: "final_answer", turnId: "t1", text: "!!!" }),
  ]);
  dropPlaceholderAnswers(snapshot, "t1", dropsFillerWords);
  return snapshot.messages.map((message) => message.id);
}
compare("drop-placeholder-filler", () => placeholderIds(true));
compare("drop-placeholder-keep-filler", () => placeholderIds(false));
direct(
  "drop-placeholder-direct",
  () =>
    turnLifecycleOps.dropPlaceholderAnswersNative(
      [
        {
          author: "assistant",
          turnId: "t1",
          itemType: "final_answer",
          text: "!!!",
          status: "completed",
          hasAttachments: false,
          hasImage: true,
          hasVideo: false,
          hasQuestionPrompt: false,
          hasUiBlock: false,
          hasLetterNumber: false,
          isFiller: false,
        },
      ],
      "t1",
      true,
    ),
  [],
);

function emptyAttemptIds(): string[] {
  const messages = [
    msg({ id: "e1", itemType: "agentMessage", turnId: "t1", text: "  " }),
    msg({ id: "e2", itemType: "final_answer", turnId: "t1", text: "" }),
    msg({ id: "e3", itemType: "commentary", turnId: "t1", text: "" }),
    msg({ id: "e4", itemType: "agentMessage", turnId: "t1", text: "words" }),
    msg({
      id: "e5",
      itemType: "agentMessage",
      turnId: "t1",
      text: "",
      attachments: [attachment("f.txt", "file")],
    }),
    msg({ id: "e6", itemType: "agentMessage", turnId: "other", text: "" }),
    msg({ id: "e7", itemType: "final_answer", turnId: "t1", text: "answer" }),
  ];
  dropEmptyAttempts(messages, "t1");
  return messages.map((message) => message.id);
}
compare("drop-empty-attempts", () => emptyAttemptIds());

compare("empty-attempt-direct-true", () =>
  isEmptyAttemptText(msg({ itemType: "commentary", turnId: "t1", text: " " }), "t1"),
);
compare("empty-attempt-direct-false-text", () =>
  isEmptyAttemptText(msg({ itemType: "agentMessage", turnId: "t1", text: "hi" }), "t1"),
);
compare("empty-attempt-direct-undefined", () => isEmptyAttemptText(undefined, "t1"));
compare("empty-attempt-direct-final", () =>
  isEmptyAttemptText(msg({ itemType: "final_answer", turnId: "t1", text: "" }), "t1"),
);

compare("code-mode-plain", () => codeModeOpenBotTool({ tool: "openbot.history_read" }));
compare("code-mode-bridged", () =>
  codeModeOpenBotTool({ tool: "openbot.tool_call", input: { name: "openbot.remember" } }),
);
compare("code-mode-bridged-plain-name", () =>
  codeModeOpenBotTool({ tool: "openbot.tool_call", input: { name: "remember" } }),
);
compare("code-mode-other", () => codeModeOpenBotTool({ tool: "other" }));
compare("code-mode-empty-suffix", () => codeModeOpenBotTool({ tool: "openbot." }));
compare("code-mode-string", () => codeModeOpenBotTool("call"));
compare("code-mode-null", () => codeModeOpenBotTool(null));
compare("code-mode-nonstring-tool", () => codeModeOpenBotTool({ tool: 5 }));
direct(
  "code-mode-direct",
  () => turnLifecycleOps.codeModeOpenBotToolNative({ tool: "openbot.history_read" }),
  "history_read",
);
direct("code-mode-direct-null", () => turnLifecycleOps.codeModeOpenBotToolNative({ tool: "other" }), null);

compare("keepsnarration-no-type", () => keepsNarration({}, true));
compare("keepsnarration-reasoning", () => keepsNarration({ type: "reasoning", summary: ["x"] }, true));
compare("keepsnarration-mcp-keeping", () =>
  keepsNarration({ type: "toolCall", name: "mcp__openbot__history_read" }, true),
);
compare("keepsnarration-mcp-other", () =>
  keepsNarration({ type: "toolCall", name: "mcp__openbot__other_tool" }, false),
);
compare("keepsnarration-dynamic-keeping", () =>
  keepsNarration({ type: "dynamicToolCall", tool: "search_memories" }, true),
);
compare("keepsnarration-dynamic-other", () => keepsNarration({ type: "dynamicToolCall", tool: "other_tool" }, true));
compare("keepsnarration-mcp-server-other", () =>
  keepsNarration({ type: "mcpToolCall", server: "other", tool: "history_read" }, true),
);
compare("keepsnarration-execute-open", () =>
  keepsNarration({ type: "toolCall", name: "execute", result: { metadata: { toolCalls: [{}] } } }, false),
);
compare("keepsnarration-execute-keeping", () =>
  keepsNarration(
    { type: "toolCall", name: "execute", result: { metadata: { toolCalls: [{ tool: "openbot.history_read" }] } } },
    true,
  ),
);
compare("keepsnarration-execute-other", () =>
  keepsNarration(
    { type: "toolCall", name: "execute", result: { metadata: { toolCalls: [{ tool: "openbot.other" }] } } },
    true,
  ),
);
compare("keepsnarration-execute-empty", () =>
  keepsNarration({ type: "toolCall", name: "execute", result: { metadata: { toolCalls: [] } } }, true),
);
compare("keepsnarration-execute-no-result", () => keepsNarration({ type: "toolCall", name: "execute" }, true));
compare("keepsnarration-execute-bridged-call", () =>
  keepsNarration(
    {
      type: "toolCall",
      name: "execute",
      result: { metadata: { toolCalls: [{ tool: "openbot.tool_call", input: { name: "openbot.remember" } }] } },
    },
    true,
  ),
);
compare("keepsnarration-execute-unknown-call", () =>
  keepsNarration({ type: "toolCall", name: "execute", result: { metadata: { toolCalls: ["call"] } } }, true),
);
compare("keepsnarration-other-name", () => keepsNarration({ type: "toolCall", name: "Bash" }, true));

compare("channel-step-no-type", () => channelNoteStep({}));
compare("channel-step-agent", () => channelNoteStep({ type: "agentMessage", text: "x" }));
compare("channel-step-openbot-result", () => channelNoteStep({ type: "dynamicToolCall", tool: "channel_result" }));
compare("channel-step-mcp-other", () => channelNoteStep({ type: "mcpToolCall", server: "openbot", tool: "something" }));
compare("channel-step-execute-call", () =>
  channelNoteStep({ type: "toolCall", name: "execute", arguments: { code: "foo.channel_result(1)" } }),
);
compare("channel-step-execute-spaced-call", () =>
  channelNoteStep({ type: "toolCall", name: "execute", arguments: { code: "channel_result (1)" } }),
);
compare("channel-step-execute-word-prefix", () =>
  channelNoteStep({ type: "toolCall", name: "execute", arguments: { code: "mychannel_result(1)" } }),
);
compare("channel-step-execute-quoted", () =>
  channelNoteStep({ type: "toolCall", name: "execute", arguments: { code: 'send("openbot.channel_result")' } }),
);
compare("channel-step-execute-empty-code", () =>
  channelNoteStep({ type: "toolCall", name: "execute", arguments: { code: "" } }),
);
compare("channel-step-execute-no-args", () => channelNoteStep({ type: "toolCall", name: "execute" }));
compare("channel-step-execute-plain", () =>
  channelNoteStep({ type: "toolCall", name: "execute", arguments: { code: "print(1)" } }),
);
compare("channel-step-name-result", () => channelNoteStep({ type: "toolCall", name: "x.channel_result" }));
compare("channel-step-name-bare-result", () => channelNoteStep({ type: "toolCall", name: "channel_result" }));
compare("channel-step-name-word-prefix", () => channelNoteStep({ type: "toolCall", name: "mychannel_result" }));
compare("channel-step-name-other", () => channelNoteStep({ type: "toolCall", name: "other_tool" }));
compare("channel-step-bridge-called-result", () =>
  channelNoteStep({
    type: "toolCall",
    name: "mcp__openbot__tool_call",
    arguments: { name: "foo.channel_result" },
  }),
);
compare("channel-step-bridge-called-other", () =>
  channelNoteStep({ type: "toolCall", name: "tool_call", arguments: { name: "other" } }),
);
compare("channel-step-bridge-no-called", () => channelNoteStep({ type: "toolCall", name: "tool_call", arguments: {} }));
compare("channel-step-bridge-tool-name-field", () =>
  channelNoteStep({ type: "toolCall", name: "use_tool", arguments: { tool_name: "a_channel_result" } }),
);
direct(
  "channel-step-direct",
  () =>
    channelNoteStepNative({
      threadType: "toolCall",
      isToolItem: true,
      openBotTool: null,
      name: "execute",
      code: "channel_result(1)",
      called: null,
    }),
  "result",
);
direct(
  "channel-step-direct-null",
  () =>
    channelNoteStepNative({
      threadType: null,
      isToolItem: false,
      openBotTool: null,
      name: null,
      code: null,
      called: null,
    }),
  null,
);

compare("reaction-dynamic", () => isUserReactionCall({ type: "dynamicToolCall", tool: "react_to_user_message" }));
compare("reaction-mcp-name", () =>
  isUserReactionCall({ type: "toolCall", name: "mcp__openbot__react_to_user_message" }),
);
compare("reaction-agent", () => isUserReactionCall({ type: "agentMessage", text: "x" }));
compare("reaction-no-type", () => isUserReactionCall({}));
compare("reaction-other", () => isUserReactionCall({ type: "dynamicToolCall", tool: "other" }));

compare("writes-files-change", () => writesFiles({ type: "fileChange" }));
compare("writes-files-edit", () => writesFiles({ type: "toolCall", toolKind: "edit" }));
compare("writes-files-move", () => writesFiles({ type: "toolCall", toolKind: "move" }));
compare("writes-files-read", () => writesFiles({ type: "toolCall", toolKind: "read" }));
compare("writes-files-command", () => writesFiles({ type: "commandExecution" }));
compare("writes-files-nonstring-kind", () => writesFiles({ type: "toolCall", toolKind: 5 }));
compare("writes-files-empty", () => writesFiles({}));

compare("runs-command-execution", () => runsCommand({ type: "commandExecution" }));
compare("runs-command-execute", () => runsCommand({ type: "toolCall", toolKind: "execute" }));
compare("runs-command-read", () => runsCommand({ type: "toolCall", toolKind: "read" }));
compare("runs-command-change", () => runsCommand({ type: "fileChange" }));

compare("command-line-direct", () => commandLine({ command: "ls -la" }));
compare("command-line-arguments", () => commandLine({ arguments: { command: "pwd" } }));
compare("command-line-both", () => commandLine({ command: "ls", arguments: { command: "pwd" } }));
compare("command-line-none", () => commandLine({}));
compare("command-line-nonstring", () => commandLine({ command: 5, arguments: { command: "pwd" } }));

function restartedContext(overrides: Partial<DeliveryContext>): DeliveryContext {
  return {
    delivery: queueDelivery({
      sender: { kind: "agent", agentId: "agent-1" },
      expectsReply: false,
      replyToMessageId: "m9",
    }),
    managedAttachments: [],
    ...overrides,
  };
}
compare("restarted-ok", () => replaysStartedResult(restartedContext({ restartedResult: true, restartedTurnId: "t9" })));
compare("restarted-no-flag", () => replaysStartedResult(restartedContext({ restartedTurnId: "t9" })));
compare("restarted-no-turn", () => replaysStartedResult(restartedContext({ restartedResult: true })));
compare("restarted-user-sender", () =>
  replaysStartedResult({
    delivery: queueDelivery({ sender: { kind: "user" }, expectsReply: false, replyToMessageId: "m9" }),
    managedAttachments: [],
    restartedResult: true,
    restartedTurnId: "t9",
  }),
);
compare("restarted-expects-reply", () =>
  replaysStartedResult({
    delivery: queueDelivery({
      sender: { kind: "agent", agentId: "agent-1" },
      expectsReply: true,
      replyToMessageId: "m9",
    }),
    managedAttachments: [],
    restartedResult: true,
    restartedTurnId: "t9",
  }),
);

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} turn lifecycle case(s) differ. See ${join(outDir, "report.json")}`);
}
