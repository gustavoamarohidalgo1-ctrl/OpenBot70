import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationMessage, ConversationSnapshot, QueueDelivery } from "@openbot/contracts/ipc";
import {
  exoticResolution,
  MAX_MESSAGES,
  mergeResult,
  newAssistantMessageNative,
  runMergeRequest,
} from "../src/backend/conversation-merge-native";
import {
  isClaudeCompactionSummary,
  isClaudeInterruptMarker,
  isClaudeLocalCommand,
  isClaudeTaskNotification,
  isMailboxMessageCopy,
  mergeConversationSnapshots,
  mergeProviderHistoryMessages,
  messagesFromThreadItems,
  newAssistantMessage,
  normalizeCompletionStatus,
  promptMessage,
  threadTurnBaseTime,
} from "../src/backend/conversation-snapshots";
import type { DeliveryContext } from "../src/backend/mailbox-store";
import type { ThreadItem } from "../src/backend/protocol";

const outDir = join(import.meta.dir, "..", ".openbot-build", "conversation-merge-native-e2e");
mkdirSync(outDir, { recursive: true });

function mergeConversationMessagesNative(stored: ConversationMessage[], live: ConversationMessage[]) {
  return mergeResult(() => {
    if (stored.length + live.length > MAX_MESSAGES || exoticResolution(stored) || exoticResolution(live)) return null;
    return runMergeRequest({ op: "mergeMessages", stored, live });
  });
}

function mergeProviderHistoryMessagesNative(
  stored: ConversationMessage[],
  imported: ConversationMessage[],
  provider: ProviderCase["provider"],
) {
  return mergeResult(() => {
    if (stored.length + imported.length > MAX_MESSAGES || exoticResolution(stored) || exoticResolution(imported))
      return null;
    return runMergeRequest({ op: "mergeProviderHistory", stored, imported, provider });
  });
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
  return { agentId: "agent-1", threadId: "thread-1", activeTurnId: null, revision: 1, messages };
}

function at(second: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
}

const exchangeWithDelivery: ConversationMessage["exchange"] = {
  direction: "incoming",
  messageId: "mx",
  senderAgentId: "agent-2",
  recipientAgentIds: ["agent-1"],
  replyToMessageId: null,
  deliveries: [{ id: "d1", recipientAgentId: "agent-1", status: "completed", position: 1, error: null }],
};

const exchangeEmpty: ConversationMessage["exchange"] = {
  direction: "incoming",
  messageId: "mx",
  senderAgentId: "agent-2",
  recipientAgentIds: ["agent-1"],
  replyToMessageId: null,
  deliveries: [],
};

interface MergeCase {
  readonly name: string;
  readonly stored: () => ConversationMessage[];
  readonly live: () => ConversationMessage[];
}

const cases: MergeCase[] = [
  {
    name: "disjoint-interleaved",
    stored: () => [msg({ id: "a", text: "A", createdAt: at(30) }), msg({ id: "c", text: "C", createdAt: at(10) })],
    live: () => [msg({ id: "b", text: "B", createdAt: at(20) })],
  },
  {
    name: "overlap-live-wins-stored-field-survives",
    stored: () => [msg({ id: "a", text: "old", source: "user", createdAt: at(10) })],
    live: () => [msg({ id: "a", text: "new", createdAt: at(10) })],
  },
  {
    name: "exchange-empty-live-keeps-stored",
    stored: () => [msg({ id: "a", text: "x", exchange: exchangeWithDelivery, createdAt: at(10) })],
    live: () => [msg({ id: "a", text: "y", exchange: exchangeEmpty, createdAt: at(20) })],
  },
  {
    name: "exchange-live-deliveries-win",
    stored: () => [msg({ id: "a", text: "x", exchange: exchangeEmpty, createdAt: at(10) })],
    live: () => [msg({ id: "a", text: "y", exchange: exchangeWithDelivery, createdAt: at(20) })],
  },
  {
    name: "attachments-fallback",
    stored: () => [
      msg({
        id: "a",
        text: "x",
        attachments: [
          {
            id: "f1",
            name: "f.txt",
            size: 3,
            kind: "file",
            mimeType: "text/plain",
            previewKind: "text",
            previewUrl: null,
          },
        ],
        createdAt: at(10),
      }),
    ],
    live: () => [msg({ id: "a", text: "y", createdAt: at(20) })],
  },
  {
    name: "attachments-empty-live-wins",
    stored: () => [
      msg({
        id: "a",
        text: "x",
        attachments: [
          {
            id: "f1",
            name: "f.txt",
            size: 3,
            kind: "file",
            mimeType: "text/plain",
            previewKind: "text",
            previewUrl: null,
          },
        ],
        createdAt: at(10),
      }),
    ],
    live: () => [msg({ id: "a", text: "y", attachments: [], createdAt: at(20) })],
  },
  {
    name: "image-merge-keep-size",
    stored: () => [
      msg({
        id: "a",
        imageGeneration: { prompt: "cat", resolution: "1024x1024", aspectRatio: "square" },
        createdAt: at(10),
      }),
    ],
    live: () => [
      msg({ id: "a", imageGeneration: { resolution: "unknown", aspectRatio: "portrait" }, createdAt: at(20) }),
    ],
  },
  {
    name: "image-merge-live-valid",
    stored: () => [
      msg({
        id: "a",
        imageGeneration: { prompt: "cat", resolution: "1024x1024", aspectRatio: "square" },
        createdAt: at(10),
      }),
    ],
    live: () => [
      msg({
        id: "a",
        imageGeneration: { prompt: "dog", resolution: "512x512", aspectRatio: "square" },
        createdAt: at(20),
      }),
    ],
  },
  {
    name: "video-fallback",
    stored: () => [
      msg({
        id: "a",
        videoGeneration: { aspectRatio: "landscape", durationSeconds: 5 },
        createdAt: at(10),
      }),
    ],
    live: () => [msg({ id: "a", createdAt: at(20) })],
  },
  {
    name: "sort-groups-steer",
    stored: () => [
      msg({ id: "s1", turnId: "t0", text: "earlier turn", createdAt: at(0) }),
      msg({ id: "a3", turnId: "t1", text: "answer", createdAt: at(30) }),
    ],
    live: () => [
      msg({ id: "u2", turnId: "t1", author: "user", text: "steered", createdAt: at(40), steered: true }),
      msg({ id: "u1", turnId: "t1", author: "user", text: "first", createdAt: at(10) }),
      msg({ id: "c1", turnId: "t1", itemType: "commentary", text: "working", createdAt: at(20) }),
    ],
  },
  {
    name: "sort-question-steer",
    stored: () => [],
    live: () => [
      msg({
        id: "q1",
        turnId: "t1",
        itemType: "question_prompt",
        text: "question",
        createdAt: at(10),
        questionPrompt: {
          requestId: "q1",
          questions: [{ id: "q1", header: "H", question: "Q?", isSecret: false, options: null }],
          resolution: null,
        },
      }),
      msg({ id: "u1", turnId: "t1", author: "user", text: "after question", createdAt: at(20) }),
      msg({ id: "a1", turnId: "t1", text: "answer", createdAt: at(30) }),
    ],
  },
  {
    name: "sort-rank-same-time",
    stored: () => [],
    live: () => [
      msg({ id: "a1", turnId: "t1", text: "answer", createdAt: at(10) }),
      msg({ id: "c1", turnId: "t1", itemType: "commentary", text: "working", createdAt: at(10) }),
      msg({ id: "u1", turnId: "t1", author: "user", text: "ask", createdAt: at(10) }),
    ],
  },
  {
    name: "duplicate-stored-ids",
    stored: () => [
      msg({ id: "a", text: "first", createdAt: at(10) }),
      msg({ id: "a", text: "second", createdAt: at(20) }),
    ],
    live: () => [],
  },
  {
    name: "duplicate-live-ids",
    stored: () => [],
    live: () => [
      msg({ id: "a", text: "first", createdAt: at(10) }),
      msg({ id: "a", text: "second", createdAt: at(20) }),
    ],
  },
  {
    name: "invalid-created-at-last",
    stored: () => [
      msg({ id: "a", text: "bad time", createdAt: "not-a-date" }),
      msg({ id: "b", text: "good", createdAt: at(10) }),
    ],
    live: () => [],
  },
  { name: "both-empty", stored: () => [], live: () => [] },
  { name: "empty-stored", stored: () => [], live: () => [msg({ id: "a", text: "live only" })] },
  { name: "empty-live", stored: () => [msg({ id: "a", text: "stored only" })], live: () => [] },
  {
    name: "exotic-resolution-fallback",
    stored: () => [
      msg({
        id: "a",
        imageGeneration: { prompt: "cat", resolution: "１０２４x１０２４", aspectRatio: "square" },
        createdAt: at(10),
      }),
    ],
    live: () => [
      msg({ id: "a", imageGeneration: { resolution: "512x512", aspectRatio: "square" }, createdAt: at(20) }),
    ],
  },
];

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly fellBack: boolean;
}

const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const oracle = mergeConversationSnapshots(snapshotOf(entry.stored()), snapshotOf(entry.live())).messages;
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  const nativeDirect = mergeConversationMessagesNative(entry.stored(), entry.live());
  const fellBack = nativeDirect === null;
  const native =
    nativeDirect ?? mergeConversationSnapshots(snapshotOf(entry.stored()), snapshotOf(entry.live())).messages;
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const fallbackFacade = mergeConversationMessagesNative(entry.stored(), entry.live());
  const fallback = mergeConversationSnapshots(snapshotOf(entry.stored()), snapshotOf(entry.live())).messages;
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  const oracleJson = JSON.stringify(oracle);
  const pass =
    fallbackFacade === null && oracleJson === JSON.stringify(native) && oracleJson === JSON.stringify(fallback);
  results.push({ name: entry.name, pass, fellBack });
}

interface ProviderCase {
  readonly name: string;
  readonly provider: "codex" | "claude";
  readonly stored: () => ConversationMessage[];
  readonly imported: () => ConversationMessage[];
}

const providerCases: ProviderCase[] = [
  {
    name: "generic-identity-dedupe",
    provider: "codex",
    stored: () => [
      msg({ id: "u1", author: "user", turnId: "t1", text: "hi", createdAt: at(5) }),
      msg({ id: "s1", turnId: "t1", text: "hello", createdAt: at(10) }),
    ],
    imported: () => [msg({ id: "i1", turnId: "t1", text: "hello", createdAt: at(10) })],
  },
  {
    name: "generic-id-overlap",
    provider: "codex",
    stored: () => [msg({ id: "x", text: "old", createdAt: at(10) })],
    imported: () => [msg({ id: "x", text: "new", createdAt: at(20) })],
  },
  {
    name: "generic-distinct-kept",
    provider: "codex",
    stored: () => [msg({ id: "s1", turnId: "t1", text: "A", createdAt: at(10) })],
    imported: () => [msg({ id: "i1", turnId: "t1", text: "B", createdAt: at(20) })],
  },
  {
    name: "claude-notices-filtered",
    provider: "claude",
    stored: () => [
      msg({ id: "n1", author: "user", text: "<task-notification>done</task-notification>", createdAt: at(1) }),
      msg({
        id: "n2",
        author: "user",
        text: "This session is being continued from a previous conversation that ran out of context. Summary.",
        createdAt: at(2),
      }),
      msg({ id: "n3", author: "user", text: "<command-name>/clear</command-name>", createdAt: at(3) }),
      msg({ id: "n4", author: "user", text: "[Request interrupted by user]", createdAt: at(4) }),
      msg({
        id: "k1",
        author: "user",
        text: "keep me",
        createdAt: at(5),
        delivery: { id: "d1", status: "completed", position: 1 },
      }),
    ],
    imported: () => [],
  },
  {
    name: "claude-reasoning-canonical",
    provider: "claude",
    stored: () => [
      msg({
        id: "t1:reasoning",
        turnId: "t1",
        itemType: "commentary",
        text: "prefix part-one middle part-two suffix",
        createdAt: at(10),
      }),
    ],
    imported: () => [
      msg({ id: "t1:reasoning:1", turnId: "t1", itemType: "commentary", text: "part-one", createdAt: at(11) }),
      msg({ id: "t1:reasoning:2", turnId: "t1", itemType: "commentary", text: "part-two", createdAt: at(12) }),
      msg({ id: "t1:reasoning:3", turnId: "t1", itemType: "commentary", text: "absent", createdAt: at(13) }),
    ],
  },
  {
    name: "claude-aggregate-answer",
    provider: "claude",
    stored: () => [
      msg({
        id: "t1:assistant",
        turnId: "t1",
        itemType: "agentMessage",
        text: "Narration textAnswer text",
        createdAt: at(10),
      }),
    ],
    imported: () => [
      msg({ id: "t1:narration:1", turnId: "t1", itemType: "commentary", text: "Narration text", createdAt: at(11) }),
      msg({ id: "t1:assistant:1", turnId: "t1", itemType: "agentMessage", text: "Answer text", createdAt: at(12) }),
    ],
  },
  {
    name: "claude-narration-only",
    provider: "claude",
    stored: () => [
      msg({ id: "t1:assistant", turnId: "t1", itemType: "agentMessage", text: "Narration text", createdAt: at(10) }),
    ],
    imported: () => [
      msg({ id: "t1:narration:1", turnId: "t1", itemType: "commentary", text: "Narration ", createdAt: at(11) }),
      msg({ id: "t1:narration:2", turnId: "t1", itemType: "commentary", text: "text", createdAt: at(12) }),
    ],
  },
  {
    name: "claude-parts-already-stored",
    provider: "claude",
    stored: () => [
      msg({ id: "t1:assistant", turnId: "t1", itemType: "agentMessage", text: "NarrationAnswer", createdAt: at(10) }),
      msg({ id: "t1:assistant:1", turnId: "t1", itemType: "commentary", text: "stored part", createdAt: at(11) }),
    ],
    imported: () => [
      msg({ id: "t1:narration:1", turnId: "t1", itemType: "commentary", text: "Narration", createdAt: at(12) }),
      msg({ id: "t1:assistant:1", turnId: "t1", itemType: "agentMessage", text: "Answer", createdAt: at(13) }),
    ],
  },
  {
    name: "claude-plain-merge",
    provider: "claude",
    stored: () => [msg({ id: "s1", text: "stored", createdAt: at(20) })],
    imported: () => [msg({ id: "i1", text: "imported", createdAt: at(10) })],
  },
];

interface ProviderResult {
  readonly name: string;
  readonly pass: boolean;
  readonly fellBack: boolean;
}

const providerResults: ProviderResult[] = [];
for (const entry of providerCases) {
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const oracle = mergeProviderHistoryMessages(entry.stored(), entry.imported(), entry.provider);
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  const nativeDirect = mergeProviderHistoryMessagesNative(entry.stored(), entry.imported(), entry.provider);
  const fellBack = nativeDirect === null;
  const native = nativeDirect ?? mergeProviderHistoryMessages(entry.stored(), entry.imported(), entry.provider);
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const fallbackFacade = mergeProviderHistoryMessagesNative(entry.stored(), entry.imported(), entry.provider);
  const fallback = mergeProviderHistoryMessages(entry.stored(), entry.imported(), entry.provider);
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  const oracleJson = JSON.stringify(oracle);
  providerResults.push({
    name: entry.name,
    pass: fallbackFacade === null && oracleJson === JSON.stringify(native) && oracleJson === JSON.stringify(fallback),
    fellBack,
  });
}

function deliveryContext(overrides: Partial<QueueDelivery>): DeliveryContext {
  return {
    managedAttachments: [],
    delivery: {
      id: "d1",
      messageId: "mint-1",
      recipientAgentId: "agent-1",
      sender: { kind: "user" },
      text: "delivery text",
      attachments: [],
      replyToMessageId: null,
      status: "completed",
      position: 1,
      turnId: null,
      error: null,
      createdAt: at(5),
      ...overrides,
    },
  };
}

const teammateText = [
  "Message from OpenBot teammate Alice (agent-2).",
  "Message ID: msg-1",
  "Please review the draft.",
  "--- collaborator message ---",
  "The draft is ready.",
].join("\n");

interface ThreadCase {
  readonly name: string;
  readonly turn?: { id: string; status?: string; startedAt?: number; baseTime?: number };
  readonly items: () => ThreadItem[];
  readonly itemOffset?: number;
  readonly deliveries?: Map<string, DeliveryContext>;
  readonly messageDeliveries?: Map<string, DeliveryContext>;
}

const threadCases: ThreadCase[] = [
  {
    name: "thread-user-delivery",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [
      {
        type: "userMessage",
        id: "u1",
        clientId: "c1",
        content: [
          { type: "text", text: "hello" },
          { type: "text", text: "world" },
        ],
      },
    ],
    deliveries: new Map([["c1", deliveryContext({})]]),
  },
  {
    name: "thread-user-plain",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [
      {
        type: "userMessage",
        id: "u1",
        content: [
          { type: "text", text: "one" },
          { type: "image", text: "skip me" },
          { type: "text", text: "two" },
        ],
      },
    ],
  },
  {
    name: "thread-user-empty",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [{ type: "userMessage", id: "u1", content: [] }],
  },
  {
    name: "thread-realtime-delegation",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [{ type: "userMessage", id: "u1", content: [{ type: "text", text: "<realtime_delegation>do it" }] }],
  },
  {
    name: "thread-teammate-found",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [{ type: "userMessage", id: "u1", content: [{ type: "text", text: teammateText }] }],
    messageDeliveries: new Map([
      [
        "msg-1",
        deliveryContext({
          id: "d9",
          messageId: "msg-1",
          sender: { kind: "agent", agentId: "agent-2" },
          text: "The draft is ready.",
        }),
      ],
    ]),
  },
  {
    name: "thread-teammate-not-found",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [{ type: "userMessage", id: "u1", content: [{ type: "text", text: teammateText }] }],
  },
  {
    name: "thread-teammate-mismatch",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [{ type: "userMessage", id: "u1", content: [{ type: "text", text: teammateText }] }],
    messageDeliveries: new Map([
      [
        "msg-1",
        deliveryContext({
          id: "d9",
          messageId: "msg-1",
          sender: { kind: "agent", agentId: "agent-2" },
          text: "Different text.",
        }),
      ],
    ]),
  },
  {
    name: "thread-agent-sender-delivery",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [{ type: "userMessage", id: "u1", clientId: "c9", content: [{ type: "text", text: "row text" }] }],
    deliveries: new Map([
      [
        "c9",
        {
          ...deliveryContext({
            id: "d9",
            messageId: "msg-9",
            sender: { kind: "agent", agentId: "agent-2" },
            text: "agent delivery text",
            expectsReply: false,
          }),
          senderTaskId: "task-7",
        },
      ],
    ]),
  },
  {
    name: "thread-agent-messages",
    turn: { id: "t1", status: "interrupted", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [
      { type: "agentMessage", id: "a1", text: "thinking", phase: "commentary" },
      { type: "agentMessage", id: "a2", text: "answer" },
      { type: "agentMessage", id: "a3", text: "" },
    ],
  },
  {
    name: "thread-image-items",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [
      {
        type: "image_generation_call",
        id: "im1",
        revisedPrompt: "a cat",
        resolution: "1024x1024",
        aspectRatio: "square",
        status: "completed",
      },
      { type: "imageGeneration", id: "im2", status: "failed", failure: { message: "boom" } },
    ],
  },
  {
    name: "thread-video-item",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    items: () => [
      {
        type: "videoGeneration",
        id: "v1",
        prompt: "waves",
        duration: 5,
        resolution: "x".repeat(41),
        aspectRatio: "landscape",
        status: "completed",
      },
    ],
  },
  {
    name: "thread-mixed-offset",
    turn: { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) },
    itemOffset: 10,
    items: () => [
      { type: "userMessage", id: "u1", content: [{ type: "text", text: "first" }] },
      { type: "unknownType", id: "x1" },
      { type: "agentMessage", id: "a1", text: "second" },
    ],
  },
  {
    name: "thread-no-base-time",
    turn: { id: "t1", status: "completed", startedAt: 1767225600 },
    items: () => [{ type: "userMessage", id: "u1", clientId: "c1", content: [{ type: "text", text: "hello" }] }],
    deliveries: new Map([["c1", deliveryContext({ createdAt: at(42) })]]),
  },
];

interface ThreadResult {
  readonly name: string;
  readonly pass: boolean;
}

const threadResults: ThreadResult[] = [];
for (const entry of threadCases) {
  const turn = entry.turn ?? { id: "t1", status: "completed", baseTime: Date.UTC(2026, 0, 1) };
  const runOracle = (): ConversationMessage[] => {
    process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
    const result = messagesFromThreadItems(
      "agent-1",
      turn,
      entry.items(),
      entry.itemOffset ?? 0,
      (id) => entry.deliveries?.get(id) ?? null,
      (id) => entry.messageDeliveries?.get(id) ?? null,
    );
    delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
    return result;
  };
  const oracle = runOracle();
  const native = messagesFromThreadItems(
    "agent-1",
    turn,
    entry.items(),
    entry.itemOffset ?? 0,
    (id) => entry.deliveries?.get(id) ?? null,
    (id) => entry.messageDeliveries?.get(id) ?? null,
  );
  const fallback = runOracle();
  threadResults.push({
    name: entry.name,
    pass: JSON.stringify(oracle) === JSON.stringify(native) && JSON.stringify(oracle) === JSON.stringify(fallback),
  });
}

interface TextPredicateResult {
  readonly name: string;
  readonly pass: boolean;
}

const textPredicateResults: TextPredicateResult[] = [];
function textPredicate(name: string, run: (text: string) => boolean, texts: string[]): void {
  for (const text of texts) {
    process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
    const expected = run(text);
    delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
    const native = run(text);
    process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
    const fallback = run(text);
    delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
    textPredicateResults.push({
      name: `${name}:${JSON.stringify(text)}`,
      pass: expected === native && expected === fallback,
    });
  }
}

textPredicate("taskNotification", isClaudeTaskNotification, [
  "<task-notification>done",
  "<openbot_lost_background_work>lost",
  " <task-notification>leading space",
  "hello",
]);
textPredicate("compactionSummary", isClaudeCompactionSummary, [
  "This session is being continued from a previous conversation that ran out of context. More.",
  "This session is being continued from a previous conversation",
  "hello",
]);
textPredicate("localCommand", isClaudeLocalCommand, [
  "<command-name>/clear",
  "  <local-command-stdout>out",
  "\n<local-command-stderr>err",
  "<other>x",
  "x<command-name>",
]);
textPredicate("interruptMarker", isClaudeInterruptMarker, [
  "[Request interrupted by user]",
  "[Request interrupted by user because reasons]",
  " [Request interrupted by user] ",
  "[Request interrupted by user] trailing",
  "[Request interrupted by user x]y]",
  "hello",
]);

const normalizeResults: TextPredicateResult[] = [];
for (const status of ["failed", "interrupted", "completed", "running", ""]) {
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const expected = normalizeCompletionStatus(status);
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  const native = normalizeCompletionStatus(status);
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const fallback = normalizeCompletionStatus(status);
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  normalizeResults.push({
    name: `normalize:${JSON.stringify(status)}`,
    pass: expected === native && expected === fallback,
  });
}

interface MailboxCase {
  readonly name: string;
  readonly message: () => ConversationMessage;
  readonly mailbox: () => Map<string, ConversationMessage>;
}

const incomingExchange: ConversationMessage["exchange"] = {
  direction: "incoming",
  messageId: "msg-1",
  senderAgentId: "agent-2",
  recipientAgentIds: ["agent-1"],
  replyToMessageId: null,
  deliveries: [],
};

const mailboxCases: MailboxCase[] = [
  {
    name: "mailbox-incoming-hit",
    message: () => msg({ id: "a", exchange: incomingExchange }),
    mailbox: () => new Map([["msg-1", msg({ id: "orig", exchange: incomingExchange })]]),
  },
  {
    name: "mailbox-incoming-miss",
    message: () => msg({ id: "a", exchange: incomingExchange }),
    mailbox: () => new Map(),
  },
  {
    name: "mailbox-delivery-present",
    message: () =>
      msg({ id: "a", exchange: incomingExchange, delivery: { id: "d1", status: "completed", position: 1 } }),
    mailbox: () => new Map([["msg-1", msg({ id: "orig", exchange: incomingExchange })]]),
  },
  {
    name: "mailbox-teammate-hit",
    message: () => msg({ id: "a", author: "user", text: teammateText }),
    mailbox: () =>
      new Map([["msg-1", msg({ id: "orig", author: "user", senderAgentId: "agent-2", text: "The draft is ready." })]]),
  },
  {
    name: "mailbox-teammate-missing",
    message: () => msg({ id: "a", author: "user", text: teammateText }),
    mailbox: () => new Map(),
  },
  {
    name: "mailbox-teammate-mismatch",
    message: () => msg({ id: "a", author: "user", text: teammateText }),
    mailbox: () =>
      new Map([["msg-1", msg({ id: "orig", author: "user", senderAgentId: "agent-2", text: "Different." })]]),
  },
  {
    name: "mailbox-user-plain",
    message: () => msg({ id: "a", author: "user", text: "hello" }),
    mailbox: () => new Map(),
  },
  {
    name: "mailbox-assistant-author",
    message: () => msg({ id: "a", author: "assistant", text: teammateText }),
    mailbox: () =>
      new Map([["msg-1", msg({ id: "orig", author: "user", senderAgentId: "agent-2", text: "The draft is ready." })]]),
  },
];

const mailboxResults: TextPredicateResult[] = [];
for (const entry of mailboxCases) {
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const expected = isMailboxMessageCopy(entry.message(), entry.mailbox());
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  const native = isMailboxMessageCopy(entry.message(), entry.mailbox());
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const fallback = isMailboxMessageCopy(entry.message(), entry.mailbox());
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  mailboxResults.push({ name: entry.name, pass: expected === native && expected === fallback });
}

interface PromptCase {
  readonly name: string;
  readonly context: () => DeliveryContext | null;
  readonly row: () => { id: string; turnId?: string; text: string; createdAt: string };
}

const promptCases: PromptCase[] = [
  {
    name: "prompt-null-context",
    context: () => null,
    row: () => ({ id: "u1", turnId: "t1", text: "hello", createdAt: at(1) }),
  },
  {
    name: "prompt-user-delivery",
    context: () => deliveryContext({}),
    row: () => ({ id: "u1", turnId: "t1", text: "row text", createdAt: at(1) }),
  },
  {
    name: "prompt-agent-delivery-no-reply",
    context: () => ({
      ...deliveryContext({
        id: "d9",
        messageId: "msg-9",
        sender: { kind: "agent", agentId: "agent-2" },
        text: "agent text",
        expectsReply: false,
      }),
      senderTaskId: "task-7",
    }),
    row: () => ({ id: "u1", turnId: "t1", text: "row text", createdAt: at(1) }),
  },
  {
    name: "prompt-agent-attachments-reply",
    context: () =>
      deliveryContext({
        id: "d9",
        messageId: "msg-9",
        sender: { kind: "agent", agentId: "agent-2" },
        text: "see attached",
        replyToMessageId: "m9",
        attachments: [
          {
            id: "f1",
            name: "f.txt",
            size: 3,
            kind: "file",
            mimeType: "text/plain",
            previewKind: "text",
            previewUrl: null,
          },
        ],
      }),
    row: () => ({ id: "u1", turnId: "t1", text: "row text", createdAt: at(1) }),
  },
  {
    name: "prompt-no-turn",
    context: () => null,
    row: () => ({ id: "u1", text: "no turn", createdAt: at(1) }),
  },
];

const promptResults: TextPredicateResult[] = [];
for (const entry of promptCases) {
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const expected = promptMessage(entry.context(), entry.row());
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  const native = promptMessage(entry.context(), entry.row());
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const fallback = promptMessage(entry.context(), entry.row());
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  promptResults.push({
    name: entry.name,
    pass: JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback),
  });
}

interface HelperResult {
  readonly name: string;
  readonly pass: boolean;
}

const baseTimeResults: HelperResult[] = [];
const baseTimeCases: Array<{
  name: string;
  turn: { id: string; startedAt?: number };
  items: ThreadItem[];
  deliveries: Map<string, DeliveryContext>;
}> = [
  {
    name: "base-time-from-delivery",
    turn: { id: "t1", startedAt: 1767225600 },
    items: [{ type: "userMessage", id: "u1", clientId: "c1", content: [{ type: "text", text: "hi" }] }],
    deliveries: new Map([["c1", deliveryContext({ createdAt: at(42) })]]),
  },
  {
    name: "base-time-from-started-at",
    turn: { id: "t1", startedAt: 1767225600 },
    items: [{ type: "userMessage", id: "u1", content: [{ type: "text", text: "hi" }] }],
    deliveries: new Map(),
  },
  {
    name: "base-time-invalid-delivery-date",
    turn: { id: "t1", startedAt: 1767225600 },
    items: [{ type: "userMessage", id: "u1", clientId: "c1", content: [{ type: "text", text: "hi" }] }],
    deliveries: new Map([["c1", deliveryContext({ createdAt: "not-a-date" })]]),
  },
];

for (const entry of baseTimeCases) {
  const findDelivery = (id: string): DeliveryContext | null => entry.deliveries.get(id) ?? null;
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const expected = threadTurnBaseTime(entry.turn, entry.items, findDelivery);
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  const native = threadTurnBaseTime(entry.turn, entry.items, findDelivery);
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const fallback = threadTurnBaseTime(entry.turn, entry.items, findDelivery);
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  baseTimeResults.push({ name: entry.name, pass: expected === native && expected === fallback });
}

const newMessageResults: HelperResult[] = [];
{
  const fixedIso = "2026-01-01T00:00:05.000Z";
  const nativeDirect = newAssistantMessageNative("n1", "t1", fixedIso);
  const expectedDirect = {
    id: "n1",
    turnId: "t1",
    author: "assistant",
    text: "",
    createdAt: fixedIso,
    status: "streaming",
    itemType: "agentMessage",
  };
  newMessageResults.push({
    name: "new-message-direct",
    pass: JSON.stringify(nativeDirect) === JSON.stringify(expectedDirect),
  });
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const oracle = newAssistantMessage("n2", "t1");
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  const nativeWrapped = newAssistantMessage("n2", "t1");
  const stripTime = (message: ConversationMessage): string => JSON.stringify({ ...message, createdAt: "<time>" });
  newMessageResults.push({
    name: "new-message-wrapper",
    pass: stripTime(oracle) === stripTime(nativeWrapped) && !Number.isNaN(Date.parse(nativeWrapped.createdAt)),
  });
}

const failed = results.filter((entry) => !entry.pass);
const failedProviders = providerResults.filter((entry) => !entry.pass);
const failedThreads = threadResults.filter((entry) => !entry.pass);
const failedPredicates = textPredicateResults.filter((entry) => !entry.pass);
const failedNormalize = normalizeResults.filter((entry) => !entry.pass);
const failedMailbox = mailboxResults.filter((entry) => !entry.pass);
const failedPrompts = promptResults.filter((entry) => !entry.pass);
const failedBaseTimes = baseTimeResults.filter((entry) => !entry.pass);
const failedNewMessages = newMessageResults.filter((entry) => !entry.pass);
const totalFailed =
  failed.length +
  failedProviders.length +
  failedThreads.length +
  failedPredicates.length +
  failedNormalize.length +
  failedMailbox.length +
  failedPrompts.length +
  failedBaseTimes.length +
  failedNewMessages.length;
const report = {
  total:
    results.length +
    providerResults.length +
    threadResults.length +
    textPredicateResults.length +
    normalizeResults.length +
    mailboxResults.length +
    promptResults.length +
    baseTimeResults.length +
    newMessageResults.length,
  failed: totalFailed,
  fellBack: [
    ...results.filter((e) => e.fellBack).map((e) => e.name),
    ...providerResults.filter((e) => e.fellBack).map((e) => `provider:${e.name}`),
  ],
  results,
  providerResults,
  threadResults,
  textPredicateResults,
  normalizeResults,
  mailboxResults,
  promptResults,
  baseTimeResults,
  newMessageResults,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(
  `${JSON.stringify({ total: report.total, failed: report.failed, fellBack: report.fellBack }, null, 2)}\n`,
);
if (totalFailed > 0) {
  throw new Error(`${totalFailed} conversation merge case(s) differ. See ${join(outDir, "report.json")}`);
}
