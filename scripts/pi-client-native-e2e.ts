import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path, { join } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  callPi,
  callPiLarge,
  notifySafeParamsNative,
  openTurnFieldsNative,
  piToolFilePaths,
  recordPrefixNative,
} from "../src/backend/pi-client-native";

const shapeOf = <T>(value: unknown): T => JSON.parse(JSON.stringify(value));

const out = join(import.meta.dirname, "..", ".openbot-build", "pi-client-native-e2e");
mkdirSync(out, { recursive: true });

let cases = 0;

function turn(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    id: "t1",
    messageIndex: 0,
    items: {},
    openTools: [],
    stopped: false,
    failure: null,
    failureCause: null,
    stalled: null,
    compacting: false,
    finishing: false,
    ...overrides,
  };
}

function apply(record: DynamicRecord, state: DynamicRecord | null = turn(), extra: DynamicRecord = {}): DynamicRecord {
  return callPiLarge({
    op: "recordApply",
    record,
    threadId: "thread-1",
    turn: state,
    heldRecordsPresent: false,
    profileGeneration: false,
    threadRegistered: true,
    ...extra,
  });
}

function expect(name: string, actual: unknown, expected: unknown): void {
  assert.deepEqual(actual, expected, name);
  cases += 1;
}

expect(
  "record-prefix-ui",
  recordPrefixNative({
    recordType: "extension_ui_request",
    heldRecordsPresent: false,
    profileGenerationPresent: false,
    threadRegistered: true,
    turnPresent: true,
    turnFinishing: false,
  }),
  { code: "uiRequest", noteCompaction: false, holdRecord: false, openTurn: false },
);
expect(
  "record-prefix-hold",
  recordPrefixNative({
    recordType: "agent_start",
    heldRecordsPresent: false,
    profileGenerationPresent: false,
    threadRegistered: true,
    turnPresent: true,
    turnFinishing: true,
  }),
  { code: "proceed", noteCompaction: false, holdRecord: true, openTurn: false },
);
assert.equal(notifySafeParamsNative({ method: "turn/started" })?.code, "rawParams");
assert.equal(notifySafeParamsNative({ method: "item/completed" })?.code, "safeParams");
const turnFields = openTurnFieldsNative.from("turn-x", 1.5, 2000, true);
assert.deepEqual(
  turnFields,
  openTurnFieldsNative({ id: "turn-x", startedAtSeconds: 1.5, lastActivityMs: 2000, unprompted: true }),
);
const nativeTurn = turnFields?.turn;
assert.ok(isDynamicRecord(nativeTurn));
assert.equal(nativeTurn.id, "turn-x");
cases += 3;

const ui = apply({ type: "extension_ui_request", id: "u1", method: "confirm" });
expect("record-ui-request", [ui.uiRequest, ui.applied], [true, false]);
const heldPush = apply({ type: "message_start" }, turn(), { heldRecordsPresent: true });
expect("record-held-push", [heldPush.heldPush, heldPush.uiRequest], [true, false]);
const holdRecord = apply({ type: "agent_start" }, turn({ finishing: true }));
expect("record-hold-record", [holdRecord.holdRecord, holdRecord.openTurn], [true, false]);
const openTurn = apply({ type: "agent_start" }, null);
expect("record-open-turn", [openTurn.openTurn, openTurn.applied], [true, false]);
const compactionStart = shapeOf<{ updates: { compacting: boolean }; noteCompaction: boolean }>(
  apply({ type: "compaction_start" }),
);
expect("record-compaction-start", [compactionStart.updates.compacting, compactionStart.noteCompaction], [true, false]);
const compactionEnd = shapeOf<{ updates: { compacting: boolean }; noteCompaction: boolean }>(
  apply({ type: "compaction_end" }),
);
expect("record-compaction-end", [compactionEnd.updates.compacting, compactionEnd.noteCompaction], [false, true]);

const deltaRecord = {
  type: "message_update",
  assistantMessageEvent: { type: "text_delta", delta: "Hi", contentIndex: 0 },
};
const deltaNew = apply(deltaRecord, turn({ id: "t1", messageIndex: 2 }));
expect("record-delta-new", deltaNew.steps, [
  {
    kind: "notify",
    method: "item/started",
    params: { item: { id: "t1:message:2:text:0", type: "agentMessage", phase: "commentary", text: "" } },
  },
  {
    kind: "itemSet",
    id: "t1:message:2:text:0",
    item: { id: "t1:message:2:text:0", type: "agentMessage", phase: "commentary", text: "Hi" },
  },
  {
    kind: "notify",
    method: "item/agentMessage/delta",
    params: { itemId: "t1:message:2:text:0", delta: "Hi", summaryIndex: 0 },
  },
]);
const deltaExisting = apply(
  deltaRecord,
  turn({
    items: {
      "t1:message:0:text:0": { id: "t1:message:0:text:0", type: "agentMessage", phase: "commentary", text: "A" },
    },
  }),
);
expect("record-delta-existing", deltaExisting.steps, [
  {
    kind: "itemSet",
    id: "t1:message:0:text:0",
    item: { id: "t1:message:0:text:0", type: "agentMessage", phase: "commentary", text: "AHi" },
  },
  {
    kind: "notify",
    method: "item/agentMessage/delta",
    params: { itemId: "t1:message:0:text:0", delta: "Hi", summaryIndex: 0 },
  },
]);
const thinking = apply({
  type: "message_update",
  assistantMessageEvent: { type: "thinking_delta", delta: "hmm", contentIndex: 1 },
});
expect("record-thinking-delta", thinking.steps, [
  {
    kind: "notify",
    method: "item/started",
    params: { item: { id: "t1:message:0:thinking:1", type: "reasoning", text: "" } },
  },
  {
    kind: "itemSet",
    id: "t1:message:0:thinking:1",
    item: { id: "t1:message:0:thinking:1", type: "reasoning", text: "hmm" },
  },
  {
    kind: "notify",
    method: "item/reasoning/summaryTextDelta",
    params: { itemId: "t1:message:0:thinking:1", delta: "hmm", summaryIndex: 0 },
  },
]);

const messageEnd = apply({
  type: "message_end",
  message: {
    role: "assistant",
    stopReason: "toolUse",
    usage: { cacheWrite: 10, cacheWrite1h: 10 },
    content: [
      { type: "text", text: "calling" },
      { type: "thinking", thinking: "hmm" },
      { type: "toolCall", id: "tc1", name: "bash", arguments: { command: "ls -la" } },
    ],
  },
});
expect(
  "record-message-end-updates",
  [messageEnd.updates, messageEnd.stop, messageEnd.errorMessage],
  [{ messageIndex: 1 }, "toolUse", null],
);
expect("record-message-end-steps", messageEnd.steps, [
  { kind: "cacheTtl", action: "set", value: 3_600_000 },
  { kind: "itemDeletePrefix", prefix: "t1:message:0:" },
  {
    kind: "itemSet",
    id: "t1:message:0:text:0",
    item: { id: "t1:message:0:text:0", type: "agentMessage", text: "calling", phase: "commentary" },
  },
  {
    kind: "notify",
    method: "item/completed",
    params: { item: { id: "t1:message:0:text:0", type: "agentMessage", text: "calling", phase: "commentary" } },
  },
  {
    kind: "itemSet",
    id: "t1:message:0:thinking:1",
    item: { id: "t1:message:0:thinking:1", type: "reasoning", text: "hmm", summary: ["hmm"] },
  },
  {
    kind: "notify",
    method: "item/completed",
    params: { item: { id: "t1:message:0:thinking:1", type: "reasoning", text: "hmm", summary: ["hmm"] } },
  },
  {
    kind: "itemSet",
    id: "tc1",
    item: {
      id: "tc1",
      type: "dynamicToolCall",
      tool: "bash",
      arguments: { command: "ls -la" },
      command: "ls -la",
      status: "inProgress",
    },
  },
]);
const messageEndDeleteTtl = shapeOf<{ steps: unknown[] }>(
  apply({
    type: "message_end",
    message: {
      role: "assistant",
      stopReason: "stop",
      usage: { cacheWrite: 10, cacheWrite1h: 1 },
      content: [{ type: "text", text: "done" }],
    },
  }),
);
expect("record-message-end-delete-ttl", messageEndDeleteTtl.steps.slice(0, 1), [
  { kind: "cacheTtl", action: "delete" },
]);
expect("record-message-end-final", messageEndDeleteTtl.steps.slice(2), [
  {
    kind: "itemSet",
    id: "t1:message:0:text:0",
    item: { id: "t1:message:0:text:0", type: "agentMessage", text: "done", phase: "final_answer" },
  },
  {
    kind: "notify",
    method: "item/completed",
    params: { item: { id: "t1:message:0:text:0", type: "agentMessage", text: "done", phase: "final_answer" } },
  },
]);
const nonAssistant = apply({ type: "message_end", message: { role: "user", content: "hi" } });
expect("record-message-end-user", [nonAssistant.steps, "stop" in nonAssistant], [[], false]);

const toolStart = apply({
  type: "tool_execution_start",
  toolCallId: "tc1",
  toolName: "bash",
  args: { command: "echo ok" },
});
expect("record-tool-start", toolStart.steps, [
  { kind: "openTool", action: "add", id: "tc1" },
  {
    kind: "itemSet",
    id: "tc1",
    item: {
      id: "tc1",
      type: "dynamicToolCall",
      tool: "bash",
      arguments: { command: "echo ok" },
      command: "echo ok",
      status: "inProgress",
    },
  },
  {
    kind: "notify",
    method: "item/started",
    params: {
      item: {
        id: "tc1",
        type: "dynamicToolCall",
        tool: "bash",
        arguments: { command: "echo ok" },
        command: "echo ok",
        status: "inProgress",
      },
    },
    filePaths: true,
  },
]);
const toolEnd = apply(
  {
    type: "tool_execution_end",
    toolCallId: "tc1",
    toolName: "read",
    args: { path: "notes.txt" },
    isError: true,
    result: { content: [{ type: "text", text: "boom" }] },
  },
  turn({
    items: {
      tc1: { id: "tc1", type: "dynamicToolCall", tool: "read", arguments: { path: "notes.txt" }, status: "inProgress" },
    },
    openTools: ["tc1"],
  }),
);
expect("record-tool-end", toolEnd.steps, [
  { kind: "openTool", action: "delete", id: "tc1" },
  {
    kind: "itemSet",
    id: "tc1",
    item: {
      id: "tc1",
      type: "dynamicToolCall",
      tool: "read",
      arguments: { path: "notes.txt" },
      status: "failed",
      contentItems: [{ type: "inputText", text: "boom" }],
    },
  },
  {
    kind: "notify",
    method: "item/completed",
    params: {
      item: {
        id: "tc1",
        type: "dynamicToolCall",
        tool: "read",
        arguments: { path: "notes.txt" },
        status: "failed",
        contentItems: [{ type: "inputText", text: "boom" }],
      },
    },
    filePaths: true,
  },
]);

const settledFailed = apply({ type: "agent_settled" }, turn({ failure: "bad", failureCause: "provider_exited" }));
expect("record-settled-failed", settledFailed.finish, {
  status: "failed",
  failure: "bad",
  causeCode: "provider_exited",
});
const settledStalled = apply({ type: "agent_settled" }, turn({ stalled: "slow", stopped: true }));
expect("record-settled-stalled", settledStalled.finish, { status: "failed", failure: "slow", causeCode: "stalled" });
const settledStopped = apply({ type: "agent_settled" }, turn({ stopped: true }));
expect("record-settled-stopped", settledStopped.finish, { status: "interrupted", failure: null, causeCode: null });
const settledCompleted = apply({ type: "agent_settled" });
expect("record-settled-completed", settledCompleted.finish, { status: "completed", failure: null, causeCode: null });

expect(
  "complete-unended",
  callPiLarge(
    {
      op: "completeUnended",
      turnId: "t1",
      messageIndex: 0,
      items: {
        "t1:message:0:text:0": { id: "t1:message:0:text:0", type: "agentMessage", text: "answer", phase: "commentary" },
        "t1:message:0:text:1": { id: "t1:message:0:text:1", type: "agentMessage", text: "   ", phase: "commentary" },
        "t1:message:0:thinking:0": { id: "t1:message:0:thinking:0", type: "reasoning", text: "thought" },
        "t1:message:1:text:0": { id: "t1:message:1:text:0", type: "agentMessage", text: "later" },
      },
    },
    "array",
  ),
  [
    {
      id: "t1:message:0:text:0",
      item: { id: "t1:message:0:text:0", type: "agentMessage", text: "answer", phase: "final_answer" },
    },
  ],
);

const stats = callPi({
  op: "stats",
  stats: {
    tokens: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1 },
    contextUsage: { tokens: 18, contextWindow: 1000 },
    cost: 0.5,
  },
});
expect("stats-valid", stats, {
  contextUsage: { tokenUsage: { last: { totalTokens: 18 }, modelContextWindow: 1000, estimated: true } },
  usage: { usage: { inputTokens: 13, outputTokens: 5, cachedReadTokens: 2, cachedWriteTokens: 1 }, cost: 0.5 },
  contextShare: 0.018,
});
const statsBadCost = callPi({
  op: "stats",
  stats: { tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, cost: -1 },
});
expect(
  "stats-bad-cost",
  [statsBadCost.contextUsage, statsBadCost.usage, statsBadCost.contextShare],
  [null, { usage: { inputTokens: 8, outputTokens: 2, cachedReadTokens: 3, cachedWriteTokens: 4 } }, null],
);
const statsBadTokens = callPi({
  op: "stats",
  stats: { tokens: { input: 1 }, contextUsage: { tokens: 1, contextWindow: 0 } },
});
expect(
  "stats-bad-tokens",
  [statsBadTokens.contextUsage, statsBadTokens.usage, statsBadTokens.contextShare],
  [null, null, null],
);

const configured = callPi({
  op: "configurePlan",
  provider: "pi",
  params: { model: "anthropic/claude-x", effort: "none" },
});
expect(
  "configure-pi",
  [configured.invalidModel, configured.selection, configured.commands],
  [
    false,
    { provider: "anthropic", modelId: "claude-x" },
    [
      { type: "set_model", provider: "anthropic", modelId: "claude-x" },
      { type: "set_thinking_level", level: "off" },
    ],
  ],
);
const configuredKey = callPi({
  op: "configurePlan",
  provider: "openai",
  params: { model: "gpt-x", reasoningEffort: "high" },
});
expect(
  "configure-key-provider",
  [configuredKey.selection, configuredKey.commands],
  [
    { provider: "openai", modelId: "gpt-x" },
    [
      { type: "set_model", provider: "openai", modelId: "gpt-x" },
      { type: "set_thinking_level", level: "high" },
    ],
  ],
);
const configuredInvalid = callPi({ op: "configurePlan", provider: "pi", params: { model: "nomodel" } });
expect("configure-invalid", [configuredInvalid.invalidModel, configuredInvalid.commands], [true, []]);
expect(
  "model-selection",
  callPi({ op: "modelSelection", provider: "pi", model: "anthropic/claude-x" }, "nullableRecord"),
  {
    provider: "anthropic",
    modelId: "claude-x",
  },
);
expect(
  "model-selection-plain",
  callPi({ op: "modelSelection", provider: "pi", model: "plain" }, "nullableRecord"),
  null,
);
expect(
  "model-selection-provider",
  callPi({ op: "modelSelection", provider: "openai", model: "gpt-x" }, "nullableRecord"),
  {
    provider: "openai",
    modelId: "gpt-x",
  },
);
expect(
  "model-known",
  callPi(
    {
      op: "modelKnown",
      listed: { models: [{ provider: "fake", id: "model-1" }] },
      provider: "fake",
      modelId: "model-1",
    },
    "boolean",
  ),
  true,
);
expect(
  "model-unknown",
  callPi(
    {
      op: "modelKnown",
      listed: { models: [{ provider: "fake", id: "model-1" }] },
      provider: "fake",
      modelId: "model-2",
    },
    "boolean",
  ),
  false,
);

const planAsk = callPi({
  op: "uiPlan",
  record: { type: "extension_ui_request", id: "u1", method: "confirm", message: "Continue?" },
  profileGeneration: false,
  confirmLabel: "Yes",
  cancelLabel: "No",
});
expect("ui-plan-ask", planAsk, {
  action: "ask",
  id: "u1",
  method: "confirm",
  options: ["Yes", "No"],
  question: "Continue?",
});
const planSelect = callPi({
  op: "uiPlan",
  record: { type: "extension_ui_request", id: "u2", method: "select", title: "Pick", options: ["a", 1, "b"] },
  profileGeneration: false,
  confirmLabel: "Yes",
  cancelLabel: "No",
});
expect("ui-plan-select", planSelect, {
  action: "ask",
  id: "u2",
  method: "select",
  options: ["a", "b"],
  question: "Pick",
});
expect(
  "ui-plan-cancel",
  callPi({
    op: "uiPlan",
    record: { type: "extension_ui_request", id: "u3", method: "input" },
    profileGeneration: true,
    confirmLabel: "Yes",
    cancelLabel: "No",
  }),
  { action: "cancel", id: "u3" },
);
expect(
  "ui-plan-noop",
  callPi({
    op: "uiPlan",
    record: { type: "extension_ui_request", id: "u3", method: "other" },
    profileGeneration: false,
    confirmLabel: "Yes",
    cancelLabel: "No",
  }),
  { action: "noop" },
);
expect(
  "ui-answer-confirm",
  callPi({
    op: "uiAnswer",
    result: { answers: { u1: { answers: ["Yes"] } } },
    id: "u1",
    method: "confirm",
    confirm: "Yes",
  }),
  {
    type: "extension_ui_response",
    id: "u1",
    confirmed: true,
  },
);
expect(
  "ui-answer-value",
  callPi({
    op: "uiAnswer",
    result: { answers: { u2: { answers: [7, "picked"] } } },
    id: "u2",
    method: "input",
    confirm: "Yes",
  }),
  {
    type: "extension_ui_response",
    id: "u2",
    value: "picked",
  },
);
expect("ui-answer-cancel", callPi({ op: "uiAnswer", result: null, id: "u2", method: "select", confirm: "Yes" }), {
  type: "extension_ui_response",
  id: "u2",
  cancelled: true,
});
expect(
  "ui-auto-cancel",
  callPi({ op: "autoCancelUi", record: { type: "extension_ui_request", id: "u1", method: "input" } }, "nullableRecord"),
  {
    type: "extension_ui_response",
    id: "u1",
    cancelled: true,
  },
);
expect(
  "ui-auto-cancel-none",
  callPi({ op: "autoCancelUi", record: { type: "extension_ui_request", id: 5, method: "input" } }, "nullableRecord"),
  null,
);

expect(
  "open-args",
  callPi(
    {
      op: "openArgs",
      startsOnSession: true,
      requestedId: "s1",
      keyExtensionPath: "/k.js",
      profileGeneration: false,
      withExtensions: false,
      extensionPath: "/e.mjs",
      windowsArgs: ["--tools", "-bash,+powershell"],
      instructionsPath: "/i.md",
    },
    "strings",
  ),
  [
    "--session",
    "s1",
    "--extension",
    "/k.js",
    "--extension",
    "/e.mjs",
    "--tools",
    "-bash,+powershell",
    "--append-system-prompt",
    "/i.md",
  ],
);
expect(
  "open-args-profile",
  callPi(
    {
      op: "openArgs",
      startsOnSession: false,
      requestedId: null,
      keyExtensionPath: null,
      profileGeneration: true,
      withExtensions: true,
      extensionPath: "/e.mjs",
      windowsArgs: ["--ignored"],
      instructionsPath: null,
    },
    "strings",
  ),
  ["--no-tools", "--no-mcp"],
);
expect(
  "open-args-profile-no-ext",
  callPi(
    {
      op: "openArgs",
      startsOnSession: false,
      requestedId: null,
      keyExtensionPath: null,
      profileGeneration: true,
      withExtensions: false,
      extensionPath: "/e.mjs",
      windowsArgs: [],
      instructionsPath: null,
    },
    "strings",
  ),
  ["--no-tools", "--no-extensions", "--no-mcp"],
);
expect(
  "environment",
  callPi({
    op: "environment",
    processEnv: { A: "1", B: "2", DROP: undefined },
    cliPath: { B: "3", C: "4" },
    extra: { A: "6", E: "5" },
  }),
  { A: "6", B: "3", C: "4", E: "5" },
);

expect(
  "stall-sleep",
  callPi({
    op: "stallPlan",
    turnId: "t1",
    nowMs: 1000,
    lastActivityAt: 1000,
    openTools: 0,
    waitingOnUser: 0,
    compacting: false,
  }),
  {
    action: "sleep",
    ms: 600_000,
  },
);
expect(
  "stall-busy",
  callPi({
    op: "stallPlan",
    turnId: "t1",
    nowMs: 700_000,
    lastActivityAt: 1000,
    openTools: 0,
    waitingOnUser: 1,
    compacting: false,
  }),
  {
    action: "sleep",
    ms: 600_000,
  },
);
expect(
  "stall",
  callPi({
    op: "stallPlan",
    turnId: "t1",
    nowMs: 601_000,
    lastActivityAt: 1000,
    openTools: 0,
    waitingOnUser: 0,
    compacting: false,
  }),
  {
    action: "stall",
    silentFor: 600_000,
    diagnostic: "Pi sent nothing for 600000 ms; ending turn t1.",
  },
);

expect(
  "steering-after-drop",
  callPi(
    {
      op: "steeringAfterDrop",
      cleared: { steering: ["a", 5, "b", "c", "b"] },
      message: "b",
    },
    "strings",
  ),
  ["a", "c", "b"],
);
expect(
  "compaction-fail",
  callPi({ op: "compactionDecision", noOp: true, tooSmall: false, share: 0.9 }, "text"),
  "fail",
);
expect(
  "compaction-none",
  callPi({ op: "compactionDecision", noOp: true, tooSmall: false, share: null }, "text"),
  "fail",
);
expect(
  "compaction-compact",
  callPi({ op: "compactionDecision", noOp: true, tooSmall: false, share: 0.1 }, "text"),
  "alreadyCompact",
);
expect(
  "compaction-small",
  callPi({ op: "compactionDecision", noOp: true, tooSmall: true, share: 0.8 }, "text"),
  "tooSmall",
);

expect(
  "prompt-plan",
  callPi({
    op: "promptPlan",
    params: { clientTurnId: "ct", clientUserMessageId: "cu" },
    context: ["a", "b"],
    message: "m",
  }),
  {
    message: "a\n\nb\n\nm",
    turnId: "ct",
  },
);
expect(
  "prompt-plan-fallback",
  callPi({ op: "promptPlan", params: { clientUserMessageId: "cu" }, context: [], message: "m" }),
  {
    message: "m",
    turnId: "cu",
  },
);
expect(
  "prompt-plan-empty-id",
  callPi({ op: "promptPlan", params: { clientTurnId: "", clientUserMessageId: "cu" }, context: [], message: "m" }),
  {
    message: "m",
    turnId: "",
  },
);
expect("prompt-plan-none", callPi({ op: "promptPlan", params: {}, context: [], message: "m" }), {
  message: "m",
  turnId: null,
});

const home = homedir();
const work = "/work";
expect("tool-paths-cwd", piToolFilePaths("read", { path: "notes.txt" }, work), [path.posix.resolve(work, "notes.txt")]);
expect("tool-paths-at-home", piToolFilePaths("write", { path: "@~/a/../b" }, work), [
  path.posix.resolve(home, "a/../b"),
]);
expect("tool-paths-home-tilde", piToolFilePaths("edit", { path: "~" }, work), [path.posix.resolve(home, "")]);
expect("tool-paths-absolute", piToolFilePaths("read", { path: "/abs/x" }, work), [path.posix.resolve(work, "/abs/x")]);
expect("tool-paths-other-tool", piToolFilePaths("bash", { path: "notes.txt" }, work), undefined);
expect("tool-paths-empty", piToolFilePaths("read", {}, work), undefined);
expect("tool-paths-args-none", piToolFilePaths("read", null, work), undefined);
for (const [name, tool, args, cwd, homeDir] of [
  ["win-relative", "read", { path: "notes.txt" }, "C:\\Users\\me", "C:\\Users\\home"],
  ["win-dotdot", "write", { path: "..\\other\\x" }, "C:\\Users\\me", "C:\\Users\\home"],
  ["win-home", "edit", { path: "~\\proj\\a" }, "C:\\Users\\me", "C:\\Users\\home"],
  ["win-tilde", "read", { path: "~" }, "C:\\Users\\me", "C:\\Users\\home"],
  ["win-abs", "read", { path: "C:\\abs\\x" }, "C:\\Users\\me", "C:\\Users\\home"],
  ["win-rooted", "read", { path: "/rooted/x" }, "C:\\Users\\me", "C:\\Users\\home"],
  ["win-unc", "read", { path: "..\\..\\x" }, "\\\\server\\share\\dir", "\\\\server\\share\\home"],
] as const) {
  const argsPath = args.path;
  const isHome = argsPath === "~" || argsPath.startsWith("~/") || argsPath.startsWith("~\\");
  const base = isHome ? homeDir : cwd;
  const relative = isHome ? (argsPath === "~" ? "" : argsPath.slice(2)) : argsPath;
  const raw = callPi({
    op: "piToolFilePaths",
    tool,
    args,
    platform: "win32",
    homeDir,
    cwd,
    workingDirectory: "C:\\work",
  });
  expect(`tool-paths-${name}`, raw.paths, [path.win32.resolve(base, relative)]);
}
const report = { ok: true, cases };
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
