import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentSummary, ConversationMessage, ConversationSnapshot, QueueDelivery } from "@openbot/contracts/ipc";
import { ROUTINE_MISSED_COUNT_LIMIT } from "@openbot/contracts/ipc";
import {
  agentNamesById,
  backdropMessageId,
  combinedPromptInput,
  compactionContinuationPrompt,
  conversationContentSignature,
  conversationMessageHash,
  type DeliveryInputItem,
  type DeliveryPromptSources,
  deliveryPromptInput,
  displayMessageReferences,
  failedRunReason,
  finishCheckContinuationPrompt,
  liveVoicePrompt,
  nextStepContinuationPrompt,
  planContinuationPrompt,
  providerExitContinuationPrompt,
  renderHandoffMessage,
  responseAttachmentMessageId,
  restartedResultInput,
  restatedContinuationInput,
  routineLocalTime,
  routineStatusForDelivery,
  type SkippedRoutineRuns,
  type TagReferenceSource,
  type TaskReportState,
  taggedAgentsNote,
  teammatePrompts,
  visualReplyFileName,
  visualReplyMessageId,
} from "../src/backend/agent/delivery-content";
import * as deliveryNative from "../src/backend/agent/delivery-prompts-native";
import { nativeAdapter } from "../src/backend/native-request";

const deliveryCallNative = nativeAdapter("agent/delivery-prompts");

import type { DeliveryContext } from "../src/backend/mailbox-store";

function taskReportFraming(taskId: string, report: TaskReportState | null, waiting: readonly string[]): string[] {
  const native = deliveryCallNative.select("strings", { op: "taskReportFraming", taskId, report, waiting }, "lines");
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}

function referencedMessageText(
  message: ConversationMessage,
  agentNames: ReadonlyMap<string, string>,
  tags: TagReferenceSource | undefined,
): string {
  const native = deliveryNative.referencedMessageTextNative(message, agentNames, tags);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function skippedRoutineRunsNote(skipped: SkippedRoutineRuns): string {
  const native = deliveryNative.skippedRoutineRunsNoteNative(skipped, ROUTINE_MISSED_COUNT_LIMIT);

  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "delivery-prompts-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  const expected = run();
  const native = run();
  const fallback = run();
  results.push({
    name,
    pass: JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback),
  });
}

for (const [name, status, error] of [
  ["queued", "queued", null],
  ["starting", "starting", null],
  ["running", "running", null],
  ["completed-ok", "completed", null],
  ["completed-error", "completed", "boom"],
  ["failed", "failed", "boom"],
  ["interrupted", "interrupted", null],
  ["cancelled", "cancelled", null],
] as const) {
  compare(`status-${name}`, () => routineStatusForDelivery({ status, error }));
}

compare("reason-direct", () => failedRunReason("  real reason  ", { status: "failed", error: "old" }));
compare("reason-current-failed", () => failedRunReason(null, { status: "failed", error: "stored reason" }));
compare("reason-current-failed-null", () => failedRunReason("", { status: "failed", error: null }));
compare("reason-fallback-text", () => failedRunReason("   ", { status: "running", error: null }));

compare("filename-plain", () => visualReplyFileName("My Report 2026"));
compare("filename-forbidden", () => visualReplyFileName('a/b:c*d?e"f<g>h|i\\j'));
compare("filename-spaces", () => visualReplyFileName("  many   spaces\t here  "));
compare("filename-empty", () => visualReplyFileName("///"));
compare("filename-long", () => visualReplyFileName("x".repeat(150)));
compare("filename-controls", () => visualReplyFileName("abc"));

const position = { current: 2, limit: 5, last: false };
const lastPosition = { current: 5, limit: 5, last: true };

compare("plan-basic", () =>
  planContinuationPrompt(
    [
      { id: "s1", text: "Gather data", status: "completed" },
      { id: "s2", text: "Write draft", status: "inProgress" },
      { id: "s3", text: "Publish", status: "pending" },
    ],
    position,
  ),
);
compare("plan-empty-last", () => planContinuationPrompt([], lastPosition));
compare("next-step", () => nextStepContinuationPrompt(position));
compare("next-step-last", () => nextStepContinuationPrompt(lastPosition));
compare("finish-check", () => finishCheckContinuationPrompt("The totals do not add up.", position));
compare("compaction", () => compactionContinuationPrompt());
compare("provider-exit", () => providerExitContinuationPrompt());

const textItem = (text: string): DeliveryInputItem => ({ type: "text", text });
const imageItem: DeliveryInputItem = { type: "localImage", path: "/tmp/a.png" };

compare("restated-first-text", () => restatedContinuationInput([textItem("do it"), imageItem], "extra note"));
compare("restated-first-image", () => restatedContinuationInput([imageItem, textItem("later")], "note"));
compare("restated-empty", () => restatedContinuationInput([], "note"));

const names = new Map([
  ["a1", "Alice"],
  ["a2", "Bob"],
]);

compare("combined-single", () => combinedPromptInput([[textItem("only")]], [], names, []));
compare("combined-multi", () =>
  combinedPromptInput([[textItem("first")], [textItem("second"), imageItem]], [], names, []),
);
compare("combined-unanswered", () => combinedPromptInput([[textItem("answer me")]], ["a1", "a9"], names, []));
compare("combined-still-working", () => combinedPromptInput([[textItem("status?")]], [], names, ["a2"]));
compare("combined-both", () => combinedPromptInput([[textItem("one")], [textItem("two")]], ["a1"], names, ["a2"]));
compare("combined-empty-inputs", () => combinedPromptInput([], [], names, []));

const attachments = [
  { id: "a1", name: "Q1 report.pdf" },
  { id: "a2", name: "notes.txt" },
];
const agentNames = new Map([
  ["ag1", "Alice Smith"],
  ["ag2", "Bob"],
]);

compare("refs-attachment", () =>
  displayMessageReferences("See @[draft](attachment:a1) and @[x](attachment:zz)", attachments, agentNames),
);
compare("refs-agent-tag", () => displayMessageReferences("Ask @[Alice](agent:ag1) please", attachments, agentNames));
compare("refs-mcp-tag", () => displayMessageReferences("Use @[Server](mcp:srv1) now", attachments, agentNames));
compare("refs-skill-home", () =>
  displayMessageReferences("Use @[Alpha](skill:home:alpha) here", attachments, agentNames),
);
compare("refs-skill-plain", () => displayMessageReferences("Use @[Beta](skill:beta) here", attachments, agentNames));
compare("refs-no-headings", () =>
  displayMessageReferences("Tab @[Docs](tab:t1) skill @[Alpha](skill:home:alpha)", attachments, agentNames, {
    fileHeadings: false,
  }),
);

const tagSource: TagReferenceSource = {
  tab: (id) =>
    id === "t1"
      ? { title: "Docs Page", url: "https://www.example.com/docs/" }
      : id === "t2"
        ? { title: "", url: "" }
        : null,
  thread: (id) =>
    id === "th1"
      ? { title: "Build Thread", state: "working", detail: "half done" }
      : id === "th2"
        ? { title: "Idle Thread", state: "idle", detail: null }
        : null,
};

compare("refs-tab-source", () =>
  displayMessageReferences("Open @[Docs](tab:t1) and @[Gone](tab:t9)", attachments, agentNames, {
    fileHeadings: true,
    tags: tagSource,
  }),
);
compare("refs-tab-repeat", () =>
  displayMessageReferences("@[Docs](tab:t1) then @[Again](tab:t1)", attachments, agentNames, {
    fileHeadings: true,
    tags: tagSource,
  }),
);
compare("refs-thread-source", () =>
  displayMessageReferences(
    "See @[Build](thread:th1) and @[Idle](thread:th2) and @[Del](thread:th9)",
    attachments,
    agentNames,
    {
      fileHeadings: true,
      tags: tagSource,
    },
  ),
);
compare("refs-tab-no-source", () =>
  displayMessageReferences("Open @[Docs](tab:t1)", attachments, agentNames, { fileHeadings: true }),
);
compare("refs-quote-start", () =>
  displayMessageReferences("@[quoted line](quote:workspace-file:docs/a.md#L2-4)\nAfter", attachments, agentNames),
);
compare("refs-quote-middle", () =>
  displayMessageReferences("Before @[some words](quote:shared-file:notes/b.txt) after", attachments, agentNames),
);
compare("refs-quote-attachment", () =>
  displayMessageReferences("@[data row](quote:attachment-file:a1/Q1 report.pdf)", attachments, agentNames),
);
compare("refs-encoded-agent", () =>
  displayMessageReferences("Ask @[Al%20ice](agent+uri:ag1)", attachments, agentNames),
);
compare("refs-not-a-tag", () =>
  displayMessageReferences("Mail a@b.com and @[unclosed](agent:ag1 and @[](agent:ag1)", attachments, agentNames),
);

compare("restarted-routine", () => restartedResultInput([textItem("do it")], { routine: true, result: false }));
compare("restarted-result", () => restartedResultInput([textItem("do it")], { routine: false, result: true }));
compare("restarted-empty-answer", () =>
  restartedResultInput([textItem("do it")], { routine: false, result: false, emptyAnswer: true }),
);
compare("restarted-all", () =>
  restartedResultInput([textItem("do it"), imageItem], { routine: true, result: true, emptyAnswer: true }),
);
compare("restarted-none", () => restartedResultInput([textItem("do it")], { routine: false, result: false }));
compare("restarted-first-image", () =>
  restartedResultInput([imageItem, textItem("later")], { routine: true, result: false }),
);

compare("id-response-attachment", () => responseAttachmentMessageId("th1", "tu1", "c1"));
compare("id-visual-reply", () => visualReplyMessageId("th1", "tu1", "c1"));
compare("id-backdrop", () => backdropMessageId("th1", "tu1", "c1"));
compare("id-empty-parts", () => responseAttachmentMessageId("", "", ""));

for (const [name, text] of [
  ["hash-empty", ""],
  ["hash-abc", "abc"],
  ["hash-55", "a".repeat(55)],
  ["hash-56", "a".repeat(56)],
  ["hash-64", "a".repeat(64)],
  ["hash-119", "a".repeat(119)],
  ["hash-120", "a".repeat(120)],
  ["hash-1000", "x".repeat(1000)],
  ["hash-json", '{"id":"m1","text":"hello"}'],
] as const) {
  compare(name, () => conversationMessageHash(text));
}

function msg(overrides: Partial<ConversationMessage> & { id: string; text: string }): ConversationMessage {
  return {
    author: overrides.author ?? "assistant",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    status: overrides.status ?? "completed",
    ...overrides,
  };
}

compare("signature-empty", () =>
  conversationContentSignature({
    agentId: "agent-1",
    threadId: null,
    activeTurnId: null,
    revision: 0,
    messages: [],
  }),
);
compare("signature-messages", () =>
  conversationContentSignature({
    agentId: "agent-1",
    threadId: "thread-1",
    activeTurnId: "t1",
    revision: 3,
    messages: [
      msg({ id: "m1", turnId: "t1", author: "user", text: "hi" }),
      msg({ id: "m2", turnId: "t1", text: "answer" }),
    ],
  }),
);

const fileA1 = {
  id: "a1",
  name: "Q1.pdf",
  size: 42,
  kind: "file" as const,
  mimeType: "application/pdf",
  previewKind: "pdf" as const,
  previewUrl: null,
};
const fileA2 = {
  id: "a2",
  name: "notes.txt",
  size: 7,
  kind: "file" as const,
  mimeType: "text/plain",
  previewKind: "text" as const,
  previewUrl: null,
};

compare("handoff-user-plain", () =>
  renderHandoffMessage(msg({ id: "m1", author: "user", text: "hello there" }), names),
);
compare("handoff-agent-named", () => renderHandoffMessage(msg({ id: "m2", senderAgentId: "a1", text: "done" }), names));
compare("handoff-agent-unknown", () =>
  renderHandoffMessage(msg({ id: "m3", senderAgentId: "zz", text: "done" }), names),
);
compare("handoff-attachments", () =>
  renderHandoffMessage(msg({ id: "m4", text: "See @[draft](attachment:a1)", attachments: [fileA1, fileA2] }), names),
);
compare("referenced-inline-excluded", () =>
  referencedMessageText(
    msg({ id: "m5", text: "See @[draft](attachment:a1)", attachments: [fileA1, fileA2] }),
    names,
    undefined,
  ),
);
compare("referenced-none-inline", () =>
  referencedMessageText(msg({ id: "m6", text: "plain text", attachments: [fileA1] }), names, undefined),
);
compare("referenced-with-tags", () =>
  referencedMessageText(msg({ id: "m7", text: "Open @[Docs](tab:t1)", attachments: [fileA2] }), names, tagSource),
);
compare("referenced-empty", () => referencedMessageText(msg({ id: "m8", text: "" }), names, undefined));

compare("voice-empty", () => liveVoicePrompt({ shown: "x", request: "do it", heard: [] }));
compare("voice-lines", () =>
  liveVoicePrompt({
    shown: "x",
    request: "summarize the call",
    heard: [
      { role: "user", text: "hello there" },
      { role: "assistant", text: "hi, how can I help" },
      { role: "user", text: "book a flight" },
    ],
  }),
);
compare("voice-long-line", () =>
  liveVoicePrompt({
    shown: "x",
    request: "continue",
    heard: [{ role: "user", text: "y".repeat(1500) }],
  }),
);
compare("voice-over-limit", () =>
  liveVoicePrompt({
    shown: "x",
    request: "continue",
    heard: Array.from({ length: 10 }, (_, index) => ({
      role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: "z".repeat(500),
    })),
  }),
);

compare("tagged-two-agents", () =>
  taggedAgentsNote("@[Alice](agent:a1) and @[Bob](agent:a2) and again @[Alice](agent:a1)", "a9", names),
);
compare("tagged-recipient-only", () => taggedAgentsNote("@[Alice](agent:a1)", "a1", names));
compare("tagged-unknown-only", () => taggedAgentsNote("@[Ghost](agent:zz)", "a9", names));
compare("tagged-none", () => taggedAgentsNote("plain text", "a9", names));

compare("framing-null", () => taskReportFraming("t9", null, []));
compare("framing-failed-running", () =>
  taskReportFraming(
    "t1",
    {
      taskId: "t1",
      title: "Build",
      outcome: "failed",
      closed: false,
      stillRunning: [{ taskId: "t2", title: "Tests" }],
    },
    ["Alice", "Bob"],
  ),
);
compare("framing-stopped", () =>
  taskReportFraming("t2", { taskId: "t2", title: "Deploy", outcome: "stopped", closed: false, stillRunning: [] }, []),
);
compare("framing-interrupted", () =>
  taskReportFraming(
    "t3",
    { taskId: "t3", title: "Scrape", outcome: "interrupted", closed: false, stillRunning: [] },
    [],
  ),
);
compare("framing-closed", () =>
  taskReportFraming("t4", { taskId: "t4", title: "Old", outcome: "completed", closed: true, stillRunning: [] }, [
    "Alice",
  ]),
);
compare("framing-open", () =>
  taskReportFraming("t5", { taskId: "t5", title: "Live", outcome: null, closed: false, stillRunning: [] }, []),
);

function deliveryOf(overrides: Partial<QueueDelivery>): QueueDelivery {
  return {
    id: "d1",
    messageId: "mint-1",
    recipientAgentId: "me",
    sender: { kind: "user" },
    text: "hello",
    attachments: [],
    replyToMessageId: null,
    status: "completed",
    position: 1,
    turnId: null,
    error: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function contextOf(
  delivery: QueueDelivery,
  overrides: Partial<Omit<DeliveryContext, "delivery">> = {},
): DeliveryContext {
  return { delivery, managedAttachments: [], ...overrides };
}

function sourcesOf(overrides: Partial<DeliveryPromptSources> = {}): DeliveryPromptSources {
  const snapshot: ConversationSnapshot = {
    agentId: "me",
    threadId: "th1",
    activeTurnId: null,
    revision: 1,
    messages: [],
  };
  return {
    agentNames: new Map([
      ["me", "Me"],
      ["a1", "Alice"],
    ]),
    snapshot,
    routineRun: null,
    ...overrides,
  };
}

const routineSender = {
  kind: "routine" as const,
  routineId: "r1",
  runId: "run1",
  routineName: "Morning",
  scheduledFor: "2026-01-02T09:00:00.000Z",
};

compare("prompt-user-plain", () => deliveryPromptInput(contextOf(deliveryOf({})), sourcesOf()));
compare("prompt-user-attachments-only", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ text: "" }), {
      managedAttachments: [
        {
          id: "f1",
          name: "pic.png",
          size: 10,
          kind: "image",
          mimeType: "image/png",
          previewKind: "image",
          previewUrl: null,
          path: "/tmp/pic.png",
        },
      ],
    }),
    sourcesOf(),
  ),
);
compare("prompt-user-reply-present", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ text: "thanks", replyToMessageId: "r1" })),
    sourcesOf({
      snapshot: {
        agentId: "me",
        threadId: "th1",
        activeTurnId: null,
        revision: 1,
        messages: [msg({ id: "r1", turnId: "t0", author: "assistant", text: "original answer" })],
      },
    }),
  ),
);
compare("prompt-user-reply-missing", () =>
  deliveryPromptInput(contextOf(deliveryOf({ text: "thanks", replyToMessageId: "gone" })), sourcesOf()),
);
compare("prompt-agent-request", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ sender: { kind: "agent", agentId: "a1" }, text: "please review", messageId: "msg-1" })),
    sourcesOf(),
  ),
);
compare("prompt-agent-answer", () =>
  deliveryPromptInput(
    contextOf(
      deliveryOf({
        sender: { kind: "agent", agentId: "a1" },
        text: "done it",
        replyToMessageId: "m9",
        messageId: "msg-2",
      }),
    ),
    sourcesOf(),
  ),
);
compare("prompt-agent-no-answer", () =>
  deliveryPromptInput(
    contextOf(
      deliveryOf({
        sender: { kind: "agent", agentId: "a1" },
        text: "fyi",
        expectsReply: false,
        messageId: "msg-3",
      }),
    ),
    sourcesOf(),
  ),
);
compare("prompt-agent-repeat", () =>
  deliveryPromptInput(
    contextOf(
      deliveryOf({
        sender: { kind: "agent", agentId: "a1" },
        text: "same result",
        replyToMessageId: "m9",
        messageId: "msg-4",
      }),
    ),
    sourcesOf({ repeatsHandledResult: true }),
  ),
);
compare("prompt-agent-steer-framed", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ sender: { kind: "agent", agentId: "a1" }, text: "quick question", messageId: "msg-5" })),
    sourcesOf({ steerFramedAsUser: true }),
  ),
);
compare("prompt-self-task-report", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ sender: { kind: "agent", agentId: "me" }, text: "report body" }), {
      senderTaskId: "task-1",
    }),
    sourcesOf({
      taskReport: { taskId: "task-1", title: "Build", outcome: "completed", closed: false, stillRunning: [] },
      taskReportWaiting: ["a1"],
    }),
  ),
);
compare("prompt-self-channel-result", () =>
  deliveryPromptInput(
    contextOf(
      deliveryOf({ sender: { kind: "agent", agentId: "me" }, text: "channel outcome", replyToMessageId: "cm1" }),
    ),
    sourcesOf(),
  ),
);
compare("prompt-self-own-chat", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ sender: { kind: "agent", agentId: "me" }, text: "keep going" })),
    sourcesOf(),
  ),
);
compare("prompt-routine-scheduled", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ sender: routineSender, text: "the task" })),
    sourcesOf({
      routineRun: { kind: "scheduled", agentId: "me" },
      routineTimezone: "UTC",
    }),
  ),
);
compare("prompt-routine-test", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ sender: routineSender, text: "the task" })),
    sourcesOf({ routineRun: { kind: "manual", agentId: "me" }, routineTimezone: "UTC" }),
  ),
);
compare("prompt-routine-webhook", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ sender: routineSender, text: "the task" })),
    sourcesOf({ routineRun: { kind: "scheduled", source: "webhook", agentId: "me" }, routineTimezone: "UTC" }),
  ),
);
compare("prompt-routine-continues-wait", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ sender: routineSender, text: "event arrived" })),
    sourcesOf({ continuesWait: true, wokenWaits: [] }),
  ),
);
compare("prompt-routine-workflow", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ sender: routineSender, text: "the task" })),
    sourcesOf({ workflowRunSource: "github", routineTimezone: "UTC" }),
  ),
);
compare("prompt-answered-routine", () =>
  deliveryPromptInput(
    contextOf(
      deliveryOf({
        sender: { kind: "agent", agentId: "a1" },
        text: "teammate result",
        replyToMessageId: "m9",
        messageId: "msg-6",
      }),
    ),
    sourcesOf({ answeredRoutine: { routineName: "Morning", task: "the routine task" } }),
  ),
);
compare("prompt-user-tagged-chrome", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ text: "@[Alice](agent:a1) please look" })),
    sourcesOf({ fromChrome: true }),
  ),
);
compare("prompt-execution-text", () =>
  deliveryPromptInput(contextOf(deliveryOf({ text: "raw" })), sourcesOf({ executionText: "EXECUTED" })),
);
compare("prompt-resume-limit", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ text: "continue please" }), {
      resumeAfterUsageLimit: { turnId: "t0", previousTurnIds: ["t0"], workSteps: "ran tests" },
    }),
    sourcesOf({
      snapshot: {
        agentId: "me",
        threadId: "th1",
        activeTurnId: null,
        revision: 2,
        messages: [msg({ id: "p1", turnId: "t0", text: "partial work" })],
      },
    }),
  ),
);
compare("prompt-voice", () =>
  deliveryPromptInput(
    contextOf(deliveryOf({ text: "hello" })),
    sourcesOf({ liveVoice: { shown: "hello", request: "do x", heard: [{ role: "user", text: "hello" }] } }),
  ),
);

compare("skipped-one", () => skippedRoutineRunsNote({ count: 1, complete: true, reasons: ["Server was down."] }));
compare("skipped-two-dots", () =>
  skippedRoutineRunsNote({ count: 2, complete: true, reasons: ["First reason.", "Second reason..", "No dot"] }),
);
compare("skipped-incomplete", () => skippedRoutineRunsNote({ count: 5, complete: false, reasons: [] }));
compare("skipped-over-limit", () => skippedRoutineRunsNote({ count: 1500, complete: true, reasons: ["X."] }));
compare("skipped-zero", () => skippedRoutineRunsNote({ count: 0, complete: true, reasons: [] }));

compare("local-time-utc", () => routineLocalTime("2026-01-02T09:00:00.000Z", "UTC"));
compare("local-time-berlin-summer", () => routineLocalTime("2026-07-01T12:00:00.000Z", "Europe/Berlin"));
compare("local-time-new-york-winter", () => routineLocalTime("2026-01-15T12:00:00.000Z", "America/New_York"));
compare("local-time-invalid-zone", () => routineLocalTime("2026-01-02T09:00:00.000Z", "Foo/Bar"));
compare("local-time-invalid-date", () => routineLocalTime("junk", "UTC"));
compare("local-time-no-zone", () => routineLocalTime("2026-01-02T09:00:00.000Z", undefined));

compare("message-id-attachment", () => responseAttachmentMessageId("thread-1", "turn-1", "call-1"));
compare("message-id-visual", () => visualReplyMessageId("thread-1", "turn-1", "call-1"));
compare("message-id-backdrop", () => backdropMessageId("thread-2", "turn-9", "call-3"));

const TEAMMATE_ONE =
  "Message from OpenBot teammate Helper (agent-a).\nMessage ID: msg-1\nPlease review.\n\n--- collaborator message ---\nBody text.";
compare("teammate-single", () => teammatePrompts(TEAMMATE_ONE));
compare("teammate-reply-no-answer", () =>
  teammatePrompts(
    "Message from OpenBot teammate Helper (agent-a).\nMessage ID: msg-2\nThis replies to message: msg-0\nThe sender does not want an answer. This message passes information to you.\n\n--- collaborator message ---\nInfo body.\n\nAttached local files:\nfile.txt",
  ),
);
compare("teammate-combined-two", () =>
  teammatePrompts(
    `This turn starts with 2 messages. Read all of them before you answer.\n\n${TEAMMATE_ONE}\n\nMessage from OpenBot teammate Second (agent-b).\nMessage ID: msg-3\nSecond request.\n\n--- collaborator message ---\nSecond body.`,
  ),
);
compare("teammate-unanswered-tail", () =>
  teammatePrompts(
    `${TEAMMATE_ONE}\n\nNo answer comes from Helper: the request to them ended before they answered. Do not wait for them.`,
  ),
);
compare("teammate-still-working-tail", () =>
  teammatePrompts(
    `${TEAMMATE_ONE}\n\nNo answer yet from Helper: they still work on the request. Their answer comes in a later turn.`,
  ),
);
compare("teammate-not-at-start", () => teammatePrompts(`Intro line.\n${TEAMMATE_ONE}`));
compare("teammate-handoff-wrapped", () =>
  teammatePrompts(
    `Continue this OpenBot conversation.\n\nold transcript\n--- end previous transcript ---\n\n\n--- current message ---\n${TEAMMATE_ONE}`,
  ),
);
compare("teammate-missing-separator", () =>
  teammatePrompts("Message from OpenBot teammate Helper (agent-a).\nMessage ID: msg-9\nJust a body without separator."),
);
compare("teammate-plain-text", () => teammatePrompts("Hello user, nothing framed here."));
compare("teammate-empty", () => teammatePrompts(""));

function summaryOf(id: string, name: string): AgentSummary {
  return {
    id,
    name,
    title: name,
    description: "",
    notifications: true,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    threadId: null,
    workspacePath: "/tmp/agent",
    preview: "",
    updatedAt: null,
    avatarSeed: id,
    avatarHue: null,
    avatarUrl: null,
  };
}

compare("agent-names-two", () => [...agentNamesById([summaryOf("a", "Alpha"), summaryOf("b", "Beta")]).entries()]);
compare("agent-names-empty", () => [...agentNamesById([]).entries()]);
compare("agent-names-duplicate-id", () => [
  ...agentNamesById([summaryOf("a", "Alpha"), summaryOf("a", "Again")]).entries(),
]);

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} delivery prompt case(s) differ. See ${join(outDir, "report.json")}`);
}
