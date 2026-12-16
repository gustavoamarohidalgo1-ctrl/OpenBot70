import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EXPECTED_SCHEMA_FINGERPRINT, spawnMspConnection } from "@muse-code/sdk";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MuseAgentClient } from "../src/backend/muse-client";
import * as native from "../src/backend/muse-client-native";
import type { MspHandshakeLike, MuseSpawnOptions } from "../src/backend/muse-daemon-client-types";

const OUT = resolve(import.meta.dirname, "../.openbot-build/muse-client-native-e2e");
const results: { name: string; pass: boolean; detail?: string }[] = [];

async function check(name: string, run: () => unknown | Promise<unknown>): Promise<void> {
  try {
    await run();
    results.push({ name, pass: true });
  } catch (error) {
    results.push({
      name,
      pass: false,
      detail: error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
  }
}

const fixtureSource = `#!${process.execPath}
const fs = require("node:fs");
const readline = require("node:readline");
const send = (entry) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...entry }) + "\\n");
const log = (entry) => fs.appendFileSync(process.env.FIXTURE_LOG, JSON.stringify(entry) + "\\n");
let sessionId = null;
let lastTurnId = null;
let pending = null;
let gotApproval = false;
let gotInput = false;
const finishPending = () => {
  if (!pending || !gotApproval || !gotInput) return;
  const params = pending;
  pending = null;
  const turnId = params.commandId;
  send({ method: "item/delta", params: { sessionId, itemId: "item-1", delta: "hello sec" } });
  send({ method: "item/delta", params: { sessionId, itemId: "item-1", delta: "ret123 end" } });
  send({ method: "item/completed", params: { sessionId, item: { itemId: "item-1", kind: "agentMessage", revision: 2, status: "completed", turnId, text: "hello secret123 end" } } });
  send({ method: "session/tokenUsage", params: { sessionId, turnId, cumulative: { promptTokens: 10, totalTokens: 12, outputTokens: 2, cacheReadTokens: 4 } } });
  send({ method: "turn/completed", params: { sessionId, turnId, terminal: "failed", error: { message: "HTTP 401 Unauthorized" } } });
};
const lines = readline.createInterface({ input: process.stdin });
lines.on("close", () => process.exit(0));
lines.on("line", (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.method === undefined) return;
  const params = message.params || {};
  log({ method: message.method, params });
  const reply = (result) => send({ id: message.id, result });
  if (message.method === "initialize") return reply({ experimentalApi: false, grantedCapabilities: ["sessionMcp"], museHome: "/tmp/fake", platformFamily: "unix", platformOs: process.platform, schema: { version: 1, fingerprint: process.env.FIXTURE_FINGERPRINT }, serverInfo: { name: "muse-client-native-fixture", version: "1" }, sessionDurability: "durable", userAgent: "fixture" });
  if (message.method === "initialized") return;
  if (message.method === "model/list") return reply({ providerId: "meta", models: [{ modelId: "m-one", displayLabel: "One", providerId: "meta", variants: ["low", "high"] }, { modelId: "m-two", displayLabel: "Two", providerId: "meta" }, { modelId: "m-other", displayLabel: "Other", providerId: "other", variants: ["low"] }] });
  if (message.method === "session/start" || message.method === "session/resume") {
    sessionId = params.sessionId || "session-1";
    return reply({ session: { sessionId } });
  }
  if (message.method === "session/setModel") return reply({});
  if (message.method === "session/read") return reply({ session: { sessionId }, history: { mode: "inline", items: [{ itemId: "item-u", kind: "userMessage", revision: 1, status: "completed", turnId: lastTurnId, text: "hola" }, { itemId: "item-1", kind: "agentMessage", revision: 2, status: "completed", turnId: lastTurnId, text: "hello secret123 end" }], snapshot: null } });
  if (message.method === "view/page") return reply({ events: [{ method: "item/started", params: { sessionId, item: { itemId: "item-1", kind: "agentMessage", revision: 1, status: "inProgress", turnId: lastTurnId, text: "" } } }, { method: "item/completed", params: { sessionId, item: { itemId: "item-1", kind: "agentMessage", revision: 2, status: "completed", turnId: lastTurnId, text: "hello secret123 end" } } }, { method: "turn/completed", params: { sessionId, turnId: lastTurnId, terminal: "completed" } }], nextCursor: null });
  if (message.method === "turn/start") {
    lastTurnId = params.commandId;
    pending = params;
    gotApproval = false;
    gotInput = false;
    send({ method: "item/started", params: { sessionId, item: { itemId: "item-1", kind: "agentMessage", revision: 1, status: "inProgress", turnId: lastTurnId, text: "" } } });
    send({ method: "approval/requested", params: { sessionId, approvalId: "ap-1", currentRequirementId: { approvalId: "ap-1", sourceIndex: 1 }, availableChoices: [{ choiceId: "deny", decision: "denied", scope: "once" }, { choiceId: "ok", decision: "approved", scope: "once" }], subject: { kind: "command", command: "ls", path: "x" } } });
    send({ method: "userInput/requested", params: { sessionId, userInputId: "ui-1", questions: [{ id: "q1", header: "Pick", question: "Which?", options: [{ label: "Opt A" }, { label: "Opt B" }], selection: { mode: "single" } }] } });
    return reply({ turnId: lastTurnId, status: "accepted", commandId: lastTurnId });
  }
  if (message.method === "approval/decide") {
    gotApproval = true;
    reply({ commandId: params.commandId });
    finishPending();
    return;
  }
  if (message.method === "userInput/answer") {
    gotInput = true;
    reply({});
    finishPending();
    return;
  }
  if (message.method === "session/compact") {
    const turnId = params.commandId;
    send({ method: "item/started", params: { sessionId, item: { itemId: "item-c", kind: "compaction", revision: 1, status: "inProgress", turnId } } });
    send({ method: "item/completed", params: { sessionId, item: { itemId: "item-c", kind: "compaction", revision: 2, status: "completed", turnId, outcome: "compacted" } } });
    return reply({ status: "accepted", commandId: turnId });
  }
  if (message.method === "turn/interrupt") return reply({});
  if (message.id !== undefined) reply({});
});
`;

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

async function directChecks(): Promise<void> {
  await check("redact-mode", () => {
    assert.deepEqual(native.redactModeNative({ hasTurn: true, statusInProgress: true }), { mode: "stream" });
    assert.deepEqual(native.redactModeNative.from(true, false), { mode: "redact" });
    assert.deepEqual(native.redactModeNative.from(false, true), { mode: "redact" });
  });
  await check("stream-delta", () => {
    assert.deepEqual(native.streamDeltaHeldNative({ text: "hello secret", secrets: ["secret123"] }), { held: 6 });
    assert.deepEqual(native.streamDeltaStepNative("hello secret", ["secret123"]), {
      emit: "hello ",
      pending: "secret",
    });
    assert.deepEqual(native.streamDeltaStepNative("plain text", ["secret123"]), { emit: "plain text", pending: null });
    assert.deepEqual(native.streamDeltaStepNative("x😀", ["😀abcd"]), { emit: "x", pending: "😀" });
  });
  await check("turn-failure", () => {
    assert.equal(
      native.turnFailureNative("The model foo does not exist or you lack access.", false, false),
      "modelUnavailable",
    );
    assert.equal(
      native.turnFailureNative("MODEL FOO DOES NOT EXIST OR YOU LACK ACCESS", false, false),
      "modelUnavailable",
    );
    assert.equal(
      native.turnFailureNative(`model${"-".repeat(80)}does not exist or you lack access`, false, false),
      "modelUnavailable",
    );
    assert.equal(
      native.turnFailureNative(`model${"-".repeat(81)}does not exist or you lack access`, false, false),
      "plain",
    );
    assert.equal(native.turnFailureNative("model x\ndoes not exist or you lack access", false, false), "plain");
    for (const message of [
      "HTTP 401 Unauthorized",
      "402",
      "403 forbidden",
      "unauthorised",
      "payment required",
      "billing issue",
      "invalid api key",
      "invalid_api_key",
      "invalid-key",
      "apikey",
    ]) {
      assert.equal(native.turnFailureNative(message, true, false), "savedKeyFailed", message);
      assert.equal(native.turnFailureNative(message, false, false), "plain", message);
    }
    assert.equal(native.turnFailureNative("xapikey", true, false), "plain");
    assert.equal(native.turnFailureNative("status 500", true, false), "plain");
    assert.equal(native.turnFailureNative("status 500", true, true), "savedKeyFailed");
  });
  await check("redaction-values", () => {
    const special = 'a"b\\c\n\t';
    const expected = ["secret", "secret", special, JSON.stringify(special).slice(1, -1)].filter(
      (value) => value.length >= 4,
    );
    assert.deepEqual(native.redactionValuesNative(["secret", "abc", special, "😀"]), expected);
    assert.deepEqual(native.redactionValuesNative(["abcdef"]), ["abcdef", "abcdef"]);
  });
  await check("launch-plan", () => {
    const base = { PATH: "/bin", meta_api_key: "old", META_API_KEY: "old2", KEEP: "1" };
    const plan = native.launchPlanNative(
      false,
      base,
      { PATH: "/p", P2: "x" },
      { EXTRA: "1", Meta_Api_Key: "old3" },
      "new",
    );
    assert.deepEqual(plan.args, ["serve", "--trust-workspace", "--disable-sandbox"]);
    assert.deepEqual(plan.environment, {
      KEEP: "1",
      PATH: "/p",
      P2: "x",
      EXTRA: "1",
      MUSE_NO_AUTO_UPDATE: "1",
      META_API_KEY: "new",
    });
    const profile = native.launchPlanNative(true, {}, {}, {}, null);
    assert.deepEqual(profile.args, [
      "serve",
      "--disable-shell",
      "--disable-write",
      "-c",
      "hooks={}",
      "-c",
      "managed_hooks_path=null",
    ]);
    assert.deepEqual(profile.environment, { MUSE_NO_AUTO_UPDATE: "1" });
  });
  await check("session-open", () => {
    const resume = native.sessionOpenPlanNative(true, "id-1", "/work", "m1", {}, []);
    assert.equal(resume.error, null);
    assert.equal(resume.method, "session/resume");
    assert.deepEqual(resume.params, { sessionId: "id-1", config: { mcpServers: {} }, excludeItems: true });
    const start = native.sessionOpenPlanNative(false, "id-2", "/work", "default", { a: { transport: "stdio" } }, [
      "sessionMcp",
    ]);
    assert.equal(start.error, null);
    assert.equal(start.method, "session/start");
    assert.deepEqual(start.params, {
      sessionId: "id-2",
      config: { mcpServers: { a: { transport: "stdio" } } },
      workspaceRoot: "/work",
      providerId: "meta",
      approvalMode: "promptUnmatched",
    });
    const withModel = native.sessionOpenPlanNative(false, "id-3", "/work", "m1", {}, []);
    assert.equal(withModel.params.modelId, "m1");
    const refused = native.sessionOpenPlanNative(false, "id-4", "/work", null, { a: {} }, []);
    assert.equal(refused.error, "error.provider.museMcpRequired");
    assert.equal(native.sessionOpenCheckNative({ session: { sessionId: "s" } }, "s"), null);
    assert.equal(
      native.sessionOpenCheckNative({ session: { sessionId: "t" } }, "s"),
      "error.provider.museSessionMismatch",
    );
    assert.equal(
      native.sessionOpenCheckNative({ session: { sessionId: "" } }, "s"),
      "error.provider.museInvalidProtocol",
    );
    assert.equal(
      native.sessionOpenCheckNative(
        { session: { sessionId: "s" }, history: { mode: "inline", items: null, snapshot: null } },
        "s",
      ),
      null,
    );
  });
  await check("model-list", () => {
    const result = native.modelListNative({
      providerId: "meta",
      models: [
        {
          modelId: "a",
          displayLabel: "A",
          providerId: "meta",
          variants: ["low", "high"],
          defaultReasoningEffort: "low",
        },
        { modelId: "b", displayLabel: "B", providerId: "meta" },
        { modelId: "c", displayLabel: "C", providerId: "other", variants: ["low"] },
      ],
    });
    assert.equal(result.error, null);
    assert.deepEqual(result.data, [
      {
        model: "a",
        displayName: "A",
        defaultReasoningEffort: "low",
        supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
      },
      {
        model: "b",
        displayName: "B",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"].map((reasoningEffort) => ({
          reasoningEffort,
        })),
      },
    ]);
    assert.equal(
      native.modelListNative({ providerId: "other", models: [] }).error,
      "error.provider.museUnexpectedProvider",
    );
    assert.equal(
      native.modelListNative({ providerId: "meta", models: [{ modelId: "x" }] }).error,
      "error.provider.museInvalidProtocol",
    );
  });
  await check("thread-and-turn-plans", () => {
    assert.deepEqual(
      native.threadParamsNative({
        developerInstructions: "Be brief.",
        model: "m1",
        runtimeWorkspaceRoots: ["a", 1, "b"],
      }),
      { instructions: "Be brief.", model: "m1", roots: ["a", "b"] },
    );
    assert.equal(native.setModelParamsNative("s", null), null);
    assert.equal(native.setModelParamsNative("s", "default"), null);
    assert.deepEqual(native.setModelParamsNative("s", "m1"), {
      sessionId: "s",
      model: { modelId: "m1", providerId: "meta" },
    });
    assert.deepEqual(native.startTurnParamsNative({ effort: "high" }, "s", false, ["/w"]), {
      method: "turn/start",
      params: { sessionId: "s", workspaceRoots: ["/w"], ifBusy: "queue", reasoningEffort: "high" },
    });
    assert.deepEqual(native.startTurnParamsNative({ effort: "" }, "s", false, []), {
      method: "turn/start",
      params: { sessionId: "s", workspaceRoots: [], ifBusy: "queue" },
    });
    assert.deepEqual(native.startTurnParamsNative({ effort: "high" }, "s", true, []), {
      method: "session/compact",
      params: { sessionId: "s" },
    });
    assert.equal(native.turnAckErrorNative(true, { status: "accepted" }, "t"), null);
    assert.equal(native.turnAckErrorNative(true, { status: "rejected" }, "t"), "error.provider.museCompactRejected");
    assert.equal(native.turnAckErrorNative(false, { turnId: "t" }, "t"), null);
    assert.equal(native.turnAckErrorNative(false, { turnId: "x" }, "t"), "error.provider.museTurnMismatch");
  });
  await check("notification-plan", () => {
    assert.equal(native.notificationPlanNative("approval/requested", { approvalId: "" }).kind, "error");
    const approval = native.notificationPlanNative("approval/requested", {
      approvalId: "ap",
      currentRequirementId: { approvalId: "ap", sourceIndex: 2 },
      availableChoices: [{ choiceId: "c1", decision: "approved", scope: "once" }],
      subject: { kind: "command", command: "ls" },
    });
    assert.deepEqual(approval, {
      kind: "approval",
      approval: {
        approvalId: "ap",
        currentRequirementId: { approvalId: "ap", sourceIndex: 2 },
        availableChoices: [{ choiceId: "c1", decision: "approved", scope: "once" }],
        subject: { kind: "command", command: "ls" },
      },
      key: "ap:2",
      prefix: "ap:",
    });
    assert.deepEqual(native.notificationPlanNative("approval/resolved", {}), {
      kind: "approvalResolved",
      prefix: "null:",
    });
    const input = native.notificationPlanNative("userInput/requested", {
      userInputId: "u",
      questions: [
        {
          id: "q",
          header: "H",
          question: "Q?",
          options: [{ label: "A", description: "D" }],
          selection: { mode: "multiple" },
        },
      ],
    });
    assert.equal(input.kind, "userInput");
    assert.equal(input.key, "input:u");
    assert.deepEqual(native.notificationPlanNative("userInput/settled", {}), {
      kind: "userInputSettled",
      key: "input:null",
    });
    assert.deepEqual(
      native.notificationPlanNative("item/completed", {
        item: { itemId: "i", kind: "compaction", revision: 2, status: "completed", outcome: "compacted" },
      }),
      { kind: "item", compaction: true, status: "completed", outcome: "compacted" },
    );
    assert.deepEqual(native.notificationPlanNative("item/delta", { itemId: "i", delta: "d", field: "visibleOutput" }), {
      kind: "delta",
      itemId: "i",
      delta: "d",
      field: "visibleOutput",
      outputField: "output",
    });
    assert.deepEqual(native.notificationPlanNative("item/delta", { itemId: "", delta: "d" }), { kind: "ignore" });
    assert.deepEqual(
      native.notificationPlanNative("session/tokenUsage", {
        turnId: "t",
        cumulative: { promptTokens: 1, totalTokens: 2, outputTokens: 3 },
      }),
      {
        kind: "usage",
        turnId: "t",
        usage: { inputTokens: 1, outputTokens: 3, cachedReadTokens: 0, cachedWriteTokens: 0 },
      },
    );
    assert.deepEqual(
      native.notificationPlanNative("turn/completed", { turnId: "t", terminal: "cancelled", reason: "" }),
      {
        kind: "turnCompleted",
        turnId: "t",
        terminal: "cancelled",
        status: "interrupted",
        message: "",
        unexplained: true,
      },
    );
    assert.deepEqual(
      native.notificationPlanNative("turn/completed", { turnId: "t", terminal: "failed", error: { message: "boom" } }),
      { kind: "turnCompleted", turnId: "t", terminal: "failed", status: "failed", message: "boom", unexplained: false },
    );
    assert.deepEqual(native.notificationPlanNative("unknown", {}), { kind: "ignore" });
    assert.deepEqual(native.notificationPlanNative("view/gap", {}), { kind: "gap" });
  });
  await check("approval-choice", () => {
    const choices = [
      { choiceId: "d", decision: "denied", scope: "once" },
      { choiceId: "a", decision: "abort", scope: "once" },
      { choiceId: "ok", decision: "approved", scope: "once" },
    ];
    assert.equal(native.approvalChoiceNative({ decision: "accept" }, choices), "ok");
    assert.equal(native.approvalChoiceNative({ decision: "approved" }, choices), "ok");
    assert.equal(
      native.approvalChoiceNative({ decision: "accept" }, [{ choiceId: "d", decision: "denied", scope: "once" }]),
      null,
    );
    assert.equal(native.approvalChoiceNative({ decision: "decline" }, choices), "d");
    assert.equal(native.approvalChoiceNative(null, [{ choiceId: "a", decision: "abort", scope: "once" }]), "a");
    assert.equal(native.approvalChoiceNative({}, []), null);
  });
  await check("user-input-answers", () => {
    const questions = [
      {
        id: "one",
        header: "H",
        question: "Q",
        options: [{ label: "A" }, { label: "B" }],
        selection: { mode: "single" },
      },
      {
        id: "many",
        header: "H",
        question: "Q",
        options: [{ label: "A" }, { label: "B" }],
        selection: { mode: "multiple" },
      },
      { id: "free", header: "H", question: "Q", options: [], selection: { mode: "single" } },
    ];
    const answers = native.userInputAnswersNative(questions, {
      answers: { one: { answers: ["B", "note"] }, many: { answers: ["A", "B"] }, free: { answers: ["text"] } },
    });
    assert.deepEqual(answers, [
      { questionId: "one", selectedLabel: "B", note: "note" },
      { questionId: "many", selectedLabels: ["A", "B"] },
      { questionId: "free", freeText: "text" },
    ]);
  });
  await check("history-plans", () => {
    const item = (itemId: string, revision: number, status = "completed") => ({
      itemId,
      kind: "agentMessage",
      revision,
      status,
      text: "hi",
    });
    const inline = { session: { sessionId: "s" }, history: { mode: "inline", items: [item("i", 1)], snapshot: null } };
    assert.deepEqual(native.historyReadPlanNative(inline, "s", false), { error: null, source: "items" });
    assert.deepEqual(native.historyReadPlanNative(inline, "s", true), { error: null, source: "paginate" });
    assert.deepEqual(
      native.historyReadPlanNative(
        {
          session: { sessionId: "s" },
          history: { mode: "snapshot", items: null, snapshot: { schemaVersion: 1, state: { items: [item("i", 1)] } } },
        },
        "s",
        false,
      ),
      { error: null, source: "snapshot" },
    );
    assert.equal(native.historyReadPlanNative(inline, "x", false).error, "error.provider.museHistoryOwner");
    assert.equal(
      native.historyReadPlanNative({ session: { sessionId: "s" } }, "s", false).error,
      "error.provider.museHistoryMissing",
    );
    assert.equal(native.historyReadPlanNative({}, "s", false).error, "error.provider.museInvalidProtocol");
    const page = {
      events: [
        { method: "item/completed", params: { sessionId: "s", item: item("a", 2) } },
        { method: "turn/completed", params: { sessionId: "s", turnId: "t", terminal: "cancelled" } },
        { method: "item/completed", params: { sessionId: "s", item: item("a", 1) } },
        { method: "item/completed", params: { sessionId: "s", item: item("a", 3) } },
      ],
      nextCursor: null,
    };
    assert.deepEqual(native.historyPagePlanNative(page, "s", true, [{ itemId: "a", revision: 2 }]), {
      error: null,
      writes: [{ index: 3, itemId: "a", revision: 3 }],
      terminals: [{ turnId: "t", status: "interrupted" }],
    });
    assert.equal(
      native.historyPagePlanNative(
        { events: [{ method: "item/completed", params: { sessionId: "x", item: item("a", 1) } }], nextCursor: null },
        "s",
        false,
        [],
      ).error,
      "error.provider.museHistoryMismatch",
    );
    assert.equal(
      native.historyPagePlanNative(
        { events: [{ method: "item/completed", params: { sessionId: "s", item: {} } }], nextCursor: null },
        "s",
        false,
        [],
      ).error,
      "error.provider.museInvalidProtocol",
    );
    const gap = native.gapPagePlanNative(
      {
        events: [
          { method: "item/delta", params: { sessionId: "s", viewCursor: "c1" } },
          { method: "item/delta", params: { sessionId: "s", viewCursor: "c2" } },
          { method: "item/delta", params: { sessionId: "s", viewCursor: "next" } },
        ],
        nextCursor: null,
      },
      "s",
      "next",
    );
    assert.deepEqual(gap, {
      error: null,
      stop: true,
      actions: [
        { index: 0, cursor: "c1" },
        { index: 1, cursor: "c2" },
      ],
    });
    const gapError = native.gapPagePlanNative(
      {
        events: [
          { method: "item/delta", params: { sessionId: "s", viewCursor: "c1" } },
          { method: "item/delta", params: { sessionId: "x", viewCursor: "c2" } },
        ],
        nextCursor: null,
      },
      "s",
      "next",
    );
    assert.equal(gapError.error, "error.provider.museHistoryMismatch");
    assert.deepEqual(gapError.actions, [{ index: 0, cursor: "c1" }]);
  });
  await check("publish-and-initialize", () => {
    assert.deepEqual(native.publishDecisionNative("t", false, "i", null, null, 1, "inProgress"), {
      publish: true,
      eventMethod: "item/started",
      clearPrefix: null,
    });
    assert.deepEqual(native.publishDecisionNative("t", false, "i", "t", 1, 2, "completed"), {
      publish: true,
      eventMethod: "item/completed",
      clearPrefix: "i:",
    });
    assert.equal(native.publishDecisionNative("t", false, "i", "t", 2, 2, "completed").publish, false);
    assert.equal(native.publishDecisionNative("t", false, "i", "other", null, 1, "inProgress").publish, false);
    assert.equal(native.publishDecisionNative("t", true, "i", "other", null, 1, "inProgress").publish, true);
    assert.equal(native.publishDecisionNative("t", false, "i", "", null, 1, "inProgress").publish, true);
    assert.equal(native.initializeErrorNative(true, 1, "durable"), "error.provider.museStartStopped");
    assert.equal(native.initializeErrorNative(false, 2, "durable"), "error.provider.museProtocolVersion");
    assert.equal(native.initializeErrorNative(false, 1, "ephemeral"), "error.provider.museHistoryRequired");
    assert.equal(native.initializeErrorNative(false, 1, "durable"), null);
  });
}

async function workspaceCheck(root: string): Promise<void> {
  await check("workspace-roots", async () => {
    const cwd = join(root, "workspace");
    const shared = join(root, "shared");
    const linked = join(root, "linked");
    await mkdir(cwd);
    await mkdir(shared);
    await symlink(cwd, linked, "junction");
    const expected = await realpath(cwd);
    const expectedShared = await realpath(shared);
    assert.deepEqual(native.workspaceRootsNative([linked, cwd, shared, shared], process.platform), [
      expected,
      expectedShared,
    ]);
    assert.deepEqual(native.workspaceRootsNative([join(root, "missing"), join(root, "missing")], process.platform), [
      join(root, "missing"),
    ]);
  });
}

interface FixtureLogEntry {
  method: string;
  params: DynamicRecord;
}

const shapeOf = <T>(value: unknown): T => JSON.parse(JSON.stringify(value));

function spawnHandshake(options: MuseSpawnOptions): MspHandshakeLike {
  const connection = spawnMspConnection(options);
  return {
    close: () => connection.close(),
    initialize: (params) => {
      const info = params.clientInfo;
      const record = isDynamicRecord(info) ? info : {};
      const name = typeof record.name === "string" ? record.name : "openbot";
      const version = typeof record.version === "string" ? record.version : "0.0.0";
      const title = typeof record.title === "string" ? { title: record.title } : {};
      const capabilities =
        params.capabilities === undefined ? {} : { capabilities: JSON.parse(JSON.stringify(params.capabilities)) };
      return connection.initialize({ ...capabilities, clientInfo: { name, version, ...title } });
    },
  };
}

async function integratedCheck(root: string): Promise<void> {
  await check("integrated-client", async () => {
    const executable = join(root, "fixture.cjs");
    const cwd = join(root, "workspace-client");
    const logPath = join(root, "fixture.jsonl");
    await mkdir(cwd);
    await writeFile(executable, fixtureSource);
    await chmod(executable, 0o700);
    const client = new MuseAgentClient(
      { executable, version: "fixture", source: "system" },
      {
        apiKey: () => "secret123",
        requestTimeoutMs: 10_000,
        env: { HOME: root, TMPDIR: root, FIXTURE_LOG: logPath, FIXTURE_FINGERPRINT: EXPECTED_SCHEMA_FINGERPRINT },
        spawn: spawnHandshake,
      },
    );
    const notifications: { method: string; params: unknown }[] = [];
    const requests: { method: string; params: unknown; respond: (value: unknown) => void }[] = [];
    let completed = 0;
    let compacted = 0;
    let resolveCompleted: (() => void) | undefined;
    let turnDone = new Promise<void>((done) => {
      resolveCompleted = done;
    });
    client.on("notification", (event) => {
      notifications.push(event);
      if (event.method === "turn/completed") {
        completed += 1;
        if (completed === 2) compacted += 1;
        resolveCompleted?.();
      }
    });
    client.on("request", (request) => {
      const respond = (value: unknown) => client.respond(request.id, value);
      requests.push({ method: request.method, params: request.params, respond });
      if (request.method === "item/commandExecution/requestApproval") respond({ decision: "accept" });
      if (request.method === "item/tool/requestUserInput")
        respond({ answers: { q1: { answers: ["Opt A", "note text"] } } });
    });
    const request = (method: string, params: unknown) =>
      runCauseEffect(client.request(method, params, (value) => value));
    try {
      client.start();
      await request("initialize", {});
      const models = await request("model/list", {});
      assert.deepEqual(shapeOf<{ data: unknown }>(models).data, [
        {
          model: "m-one",
          displayName: "One",
          defaultReasoningEffort: "high",
          supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
        },
        {
          model: "m-two",
          displayName: "Two",
          defaultReasoningEffort: "high",
          supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"].map((reasoningEffort) => ({
            reasoningEffort,
          })),
        },
      ]);
      const started = await request("thread/start", {
        cwd,
        developerInstructions: "Be brief.",
        model: "m-one",
        runtimeWorkspaceRoots: [cwd, cwd],
      });
      const threadId = shapeOf<{ thread: { id: string } }>(started).thread.id;
      assert.ok(threadId);
      resolveCompleted = () => {
        turnDone = Promise.resolve();
      };
      await request("turn/start", {
        threadId,
        input: [
          { type: "text", text: "hola" },
          { type: "mention", path: "/tmp/note.txt" },
        ],
      });
      await waitFor(() => completed >= 1, "failed turn completed");
      await turnDone;
      assert.equal(requests.filter((entry) => entry.method === "item/commandExecution/requestApproval").length, 1);
      const approval = requests.find((entry) => entry.method === "item/commandExecution/requestApproval");
      assert.ok(approval);
      const approvalParams = shapeOf<{ turnId: string }>(approval.params);
      assert.deepEqual(approval.params, {
        threadId,
        turnId: approvalParams.turnId,
        command: "ls",
        reason: "x",
      });
      const userInput = requests.find((entry) => entry.method === "item/tool/requestUserInput");
      assert.ok(userInput);
      const questions = shapeOf<{ questions: { id: string; isOther: boolean; isSecret: boolean }[] }>(
        userInput.params,
      ).questions;
      assert.equal(questions[0]?.isOther, true);
      assert.equal(typeof questions[0]?.isSecret, "boolean");
      const deltas = notifications
        .filter((event) => event.method === "item/agentMessage/delta")
        .map((event) => shapeOf<{ delta: string }>(event.params).delta);
      assert.deepEqual(deltas, ["hello ", "••• end"]);
      const completedItem = notifications.find(
        (event) =>
          event.method === "item/completed" &&
          shapeOf<{ item: { type: string } }>(event.params).item.type === "agentMessage",
      );
      assert.ok(completedItem);
      assert.equal(shapeOf<{ item: { text: string } }>(completedItem.params).item.text, "hello ••• end");
      const usage = notifications.find((event) => event.method === "openbot/usage");
      assert.ok(usage);
      assert.deepEqual(shapeOf<{ usage: unknown }>(usage.params).usage, {
        inputTokens: 10,
        outputTokens: 2,
        cachedReadTokens: 4,
        cachedWriteTokens: 0,
      });
      const error = notifications.find((event) => event.method === "error");
      assert.ok(error);
      const errorMessage = shapeOf<{ error: { message: string } }>(error.params).error.message;
      assert.ok(errorMessage.includes("Muse could not complete this request"), errorMessage);
      assert.ok(errorMessage.includes("HTTP 401 Unauthorized"), errorMessage);
      const turnCompleted = notifications.find((event) => event.method === "turn/completed");
      assert.ok(turnCompleted);
      assert.equal(shapeOf<{ turn: { status: string } }>(turnCompleted.params).turn.status, "failed");
      const read = await request("thread/read", { threadId, includeTurns: true });
      const turns = shapeOf<{ thread: { turns: { items: { text?: string; content?: { text: string }[] }[] }[] } }>(read)
        .thread.turns;
      assert.ok(turns.length >= 1);
      const texts = turns.flatMap((turn) =>
        turn.items.map((item) => item.text ?? item.content?.map((part) => part.text).join("") ?? ""),
      );
      assert.ok(
        texts.some((text) => text.includes("hello ••• end")),
        JSON.stringify(texts),
      );
      await request("thread/compact/start", { threadId });
      await waitFor(() => compacted >= 1, "compact completed");
      const logs = (await readFile(logPath, "utf8"))
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line): FixtureLogEntry => JSON.parse(line));
      const sessionStart = logs.find((entry) => entry.method === "session/start");
      assert.equal(sessionStart?.params.modelId, "m-one");
      assert.equal(sessionStart?.params.workspaceRoot, cwd);
      const turnStart = logs.find((entry) => entry.method === "turn/start");
      assert.deepEqual(turnStart?.params.input, [
        { type: "text", text: "Be brief." },
        { type: "text", text: "hola" },
        { type: "text", text: "Attached local file: /tmp/note.txt" },
      ]);
      assert.deepEqual(turnStart?.params.workspaceRoots, [await realpath(cwd)]);
      const decide = logs.find((entry) => entry.method === "approval/decide");
      assert.equal(decide?.params.choiceId, "ok");
      const answer = logs.find((entry) => entry.method === "userInput/answer");
      assert.deepEqual(answer?.params.answers, [{ questionId: "q1", selectedLabel: "Opt A", note: "note text" }]);
      const compact = logs.find((entry) => entry.method === "session/compact");
      assert.equal(typeof compact?.params.commandId, "string");
    } finally {
      await runCauseEffect(client.stop()).catch(() => undefined);
    }
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const root = await mkdtemp(join(tmpdir(), "openbot-muse-client-native-e2e-"));
  try {
    await directChecks();
    await workspaceCheck(root);
    await integratedCheck(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  const failed = results.filter((entry) => !entry.pass);
  const report = { passed: failed.length === 0, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(
    `${JSON.stringify({ passed: report.passed, total: report.total, failed: report.failed, report: join(OUT, "report.json") })}\n`,
  );
  if (failed.length > 0) {
    process.stderr.write(`${JSON.stringify(failed, null, 2)}\n`);
    process.exit(1);
  }
}

await main();
