import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isString } from "@openbot/contracts/runtime-values";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { PiAgentClient } from "../src/backend/pi-client";
import { PiDaemonStateClient, resolvePiDaemonBinary } from "../src/backend/pi-daemon-client";
import { decodeRecordResponse, getRecord, getString, isRecord } from "../src/backend/protocol";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-state-parity-e2e");
const FAKE = join(OUT, "fake-pi.mjs");
const DEADLINE_MS = 25_000;

const FAKE_SOURCE = [
  "#!/usr/bin/env node",
  "import { appendFileSync } from 'node:fs';",
  "import { createInterface } from 'node:readline';",
  "const LOG = process.env.FAKE_PI_LOG;",
  "const SESSION = process.env.FAKE_PI_SESSION || '';",
  "const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');",
  "const log = (entry) => { if (LOG) appendFileSync(LOG, JSON.stringify(entry) + '\\n'); };",
  "let pendingCancel = null;",
  "let uiResolve = null;",
  "function respond(id, data) { send({ type: 'response', id, success: true, data }); }",
  "function assistantMessage(text, stopReason, extra = {}) {",
  "  return { role: 'assistant', content: [{ type: 'text', text }], stopReason, usage: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, cacheWrite1h: 0 }, ...extra };",
  "}",
  "async function runTurn(record, withUi) {",
  "  send({ type: 'agent_start' });",
  "  if (withUi) {",
  "    send({ type: 'extension_ui_request', id: 'ui-1', method: 'confirm', message: 'Continue?' });",
  "    await new Promise((resolveUi) => { uiResolve = resolveUi; });",
  "  }",
  "  send({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'ho', contentIndex: 0 } });",
  "  send({ type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: 'think', contentIndex: 0 } });",
  "  send({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'ho' }, { type: 'toolCall', id: 'tc1', name: 'bash', arguments: { command: 'ls' } }], stopReason: 'toolUse', usage: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, cacheWrite1h: 0 } } });",
  "  send({ type: 'tool_execution_start', toolCallId: 'tc1', toolName: 'bash', args: { command: 'ls' } });",
  "  send({ type: 'tool_execution_end', toolCallId: 'tc1', toolName: 'bash', args: { command: 'ls' }, isError: false, result: { content: [{ type: 'text', text: 'file.txt' }] } });",
  "  send({ type: 'message_end', message: assistantMessage('la!', 'stop') });",
  "  send({ type: 'agent_settled' });",
  "  respond(record.id, {});",
  "}",
  "const lines = createInterface({ input: process.stdin });",
  "lines.on('line', async (line) => {",
  "  if (!line.trim()) return;",
  "  const record = JSON.parse(line);",
  "  log({ dir: 'in', record });",
  "  if (record.type === 'extension_ui_response') { if (uiResolve) { const resolve = uiResolve; uiResolve = null; resolve(); } return; }",
  "  if (typeof record.id !== 'string') return;",
  "  if (record.type === 'get_state') respond(record.id, { sessionFile: SESSION, thinkingLevel: 'medium', isStreaming: false, isCompacting: false, model: { input: ['text', 'image'] } });",
  "  else if (record.type === 'get_available_models') respond(record.id, { models: [{ provider: 'fake', id: 'model-1', name: 'Fake 1', reasoning: true, thinkingLevelMap: { low: {}, medium: {}, high: {} } }, { provider: 'fake', id: 'model-2', name: 'Fake 2', reasoning: false }] });",
  "  else if (record.type === 'get_messages') respond(record.id, { messages: [{ role: 'user', content: [{ type: 'text', text: 'hola' }], timestamp: 1700000000000 }, { role: 'assistant', content: [{ type: 'text', text: 'hola!' }, { type: 'toolCall', id: 'tc1', name: 'bash', arguments: { command: 'ls' } }], stopReason: 'toolUse', timestamp: 1700000001000 }] });",
  "  else if (record.type === 'get_session_stats') respond(record.id, { tokens: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1 }, contextUsage: { tokens: 18, contextWindow: 1000 }, cost: 0.5 });",
  "  else if (record.type === 'switch_session') respond(record.id, { cancelled: false });",
  "  else if (record.type === 'prompt') {",
  "    const text = String(record.message ?? '');",
  "    if (text.includes('cancel-me')) { pendingCancel = record; send({ type: 'agent_start' }); send({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'ho', contentIndex: 0 } }); }",
  "    else await runTurn(record, text.includes('ui-me'));",
  "  }",
  "  else if (record.type === 'abort') {",
  "    respond(record.id, {});",
  "    if (pendingCancel) {",
  "      const pending = pendingCancel; pendingCancel = null;",
  "      send({ type: 'message_end', message: assistantMessage('ho', 'aborted') });",
  "      send({ type: 'agent_settled' });",
  "      respond(pending.id, {});",
  "    }",
  "  }",
  "  else if (record.type === 'clear_queue') respond(record.id, { steering: [] });",
  "  else respond(record.id, {});",
  "});",
  "",
].join("\n");

interface Scenario {
  label: string;
  models: unknown;
  notifications: string[];
  uiQuestion: { question: unknown; options: unknown } | null;
  steerError: string;
  readTurns: unknown;
  logCommands: unknown[];
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
  }
}

function itemText(item: unknown): string {
  if (!isRecord(item)) return "";
  if (typeof item.text === "string") return item.text;
  if (Array.isArray(item.content)) {
    return item.content.map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : "")).join("");
  }
  return "";
}

interface NormalizedItem {
  type: string;
  text: string;
  tool: string | null;
  status: string | null;
}

function normalizeItems(items: unknown): NormalizedItem[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => ({
      type: isRecord(item) && isString(item.type) ? item.type : "?",
      text: itemText(item),
      tool: isRecord(item) && isString(item.tool) ? item.tool : null,
      status: isRecord(item) && isString(item.status) ? item.status : null,
    }))
    .sort((a, b) =>
      `${a.type}:${a.text}:${a.tool}:${a.status}`.localeCompare(`${b.type}:${b.text}:${b.tool}:${b.status}`),
    );
}

async function runScenario(
  label: string,
  makeClient: (logPath: string, sessionPath: string) => AgentClient,
  logPath: string,
  sessionPath: string,
): Promise<Scenario> {
  const notifications: string[] = [];
  let uiQuestion: Scenario["uiQuestion"] = null;
  let completedCount = 0;
  const client = makeClient(logPath, sessionPath);
  client.on("notification", (notification) => {
    const params = notification.params;
    const record = isRecord(params) ? params : {};
    if (notification.method === "turn/started") {
      notifications.push(
        `turn/started:${getString(getRecord(record, "turn"), "status") ?? ""}:${record.unprompted === true ? 1 : 0}`,
      );
    } else if (notification.method === "turn/completed") {
      const turn = getRecord(record, "turn") ?? {};
      notifications.push(`turn/completed:${getString(turn, "status") ?? ""}:${turn.handledCommand === true ? 1 : 0}`);
      completedCount += 1;
    } else if (notification.method === "item/started" || notification.method === "item/completed") {
      const item = record.item;
      const itemRecord = isRecord(item) ? item : {};
      notifications.push(
        `${notification.method}:${isString(itemRecord.type) ? itemRecord.type : "?"}:${itemText(item)}:${isString(itemRecord.tool) ? itemRecord.tool : ""}:${isString(itemRecord.status) ? itemRecord.status : ""}:${isString(itemRecord.command) ? itemRecord.command : ""}`,
      );
    } else if (
      notification.method === "item/agentMessage/delta" ||
      notification.method === "item/reasoning/summaryTextDelta"
    ) {
      notifications.push(
        `${notification.method}:${isString(record.itemId) ? record.itemId : ""}:${isString(record.delta) ? record.delta : ""}`,
      );
    } else if (notification.method === "error") {
      const error = getRecord(record, "error") ?? {};
      notifications.push(`error:${getString(error, "message") ?? ""}:${getString(error, "causeCode") ?? ""}`);
    } else if (notification.method === "openbot/usage") {
      const usage = getRecord(record, "usage") ?? {};
      notifications.push(
        `usage:${String(usage.inputTokens ?? "")}/${String(usage.outputTokens ?? "")}/${String(usage.cachedReadTokens ?? "")}/${String(usage.cachedWriteTokens ?? "")}:${String(record.cost ?? "")}`,
      );
    } else if (notification.method === "thread/tokenUsage/updated") {
      const usage = getRecord(record, "tokenUsage") ?? {};
      const last = getRecord(usage, "last") ?? {};
      notifications.push(`tokenUsage:${String(last.totalTokens ?? "")}:${String(usage.modelContextWindow ?? "")}`);
    } else {
      notifications.push(notification.method);
    }
  });
  client.on("request", (request) => {
    if (request.method === "item/tool/requestUserInput" && isRecord(request.params)) {
      const questions = Array.isArray(request.params.questions) ? request.params.questions : [];
      const first = questions[0];
      const questionRecord = isRecord(first) ? first : {};
      const options = Array.isArray(questionRecord.options)
        ? questionRecord.options.map((option) => (isRecord(option) && isString(option.label) ? option.label : ""))
        : null;
      uiQuestion = { question: isString(questionRecord.question) ? questionRecord.question : null, options };
      const questionId = isString(questionRecord.id) ? questionRecord.id : "";
      const answer = options?.[0] ?? "";
      client.respond(request.id, { answers: { [questionId]: { answers: [answer] } } });
    }
  });
  try {
    client.start();
    const request = (method: string, params: unknown) =>
      runCauseEffect(client.request(method, params, decodeRecordResponse));
    await request("initialize", {});
    const models = await request("model/list", {});
    const started = await request("thread/start", {
      cwd: OUT,
      developerInstructions: "Be brief.",
      dynamicTools: [],
      model: "fake/model-1",
      effort: "low",
    });
    const threadId = getString(getRecord(started, "thread"), "id") ?? "";
    assert.ok(threadId);
    await request("turn/start", { threadId, clientTurnId: "turn-1", input: [{ type: "text", text: "ui-me" }] });
    await waitFor(() => completedCount >= 1, `${label} ui turn`);
    await request("turn/start", { threadId, clientTurnId: "turn-2", input: [{ type: "text", text: "hola" }] });
    await waitFor(() => completedCount >= 2, `${label} second turn`);
    await request("turn/start", { threadId, clientTurnId: "turn-3", input: [{ type: "text", text: "cancel-me" }] });
    {
      const deadline = Date.now() + DEADLINE_MS;
      let logged = false;
      while (!logged && Date.now() < deadline) {
        try {
          const content = await readFile(logPath, "utf8");
          logged = content.includes('"cancel-me"');
        } catch {}
        if (!logged) await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
      }
      assert.ok(logged, `${label} cancel prompt logged`);
    }
    await request("turn/interrupt", { threadId, turnId: "turn-3" });
    await waitFor(() => completedCount >= 3, `${label} cancelled turn`);
    let steerError = "";
    try {
      await request("turn/steer", { threadId, expectedTurnId: "turn-3", input: [{ type: "text", text: "more" }] });
    } catch (error) {
      steerError = error instanceof Error ? error.message : String(error);
      if (isRecord(error) && error.cause instanceof Error) steerError = error.cause.message;
    }
    const read = await request("thread/read", { threadId, includeTurns: true, cwd: OUT });
    const threadRecord = getRecord(read, "thread") ?? {};
    const readTurns = (Array.isArray(threadRecord.turns) ? threadRecord.turns : []).map((turn) => {
      const record = isRecord(turn) ? turn : {};
      return { status: typeof record.status === "string" ? record.status : null, items: normalizeItems(record.items) };
    });
    await request("thread/compact/start", { threadId });
    const logLines = (await readFile(logPath, "utf8")).trim().split("\n").filter(Boolean);
    const logCommands: unknown[] = [];
    for (const line of logLines) {
      const parsed = JSON.parse(line);
      const entry = isRecord(parsed) ? parsed : {};
      const record = isRecord(entry.record) ? entry.record : {};
      if (record.type === "extension_ui_response") {
        logCommands.push({ type: "extension_ui_response", confirmed: record.confirmed === true });
      } else if (isString(record.type)) {
        logCommands.push(record.type);
      }
    }
    return {
      label,
      models: getRecord(models, "data"),
      notifications,
      uiQuestion,
      steerError,
      readTurns,
      logCommands,
    };
  } finally {
    await runCauseEffect(client.stop()).catch(() => undefined);
  }
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  if (process.platform === "win32") {
    const report = { ok: true, skipped: "win32 fake executable needs a shell wrapper" };
    await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return;
  }
  const binary = resolvePiDaemonBinary();
  assert.ok(binary, "openbot-pi binary not found; run cargo build --release --manifest-path native/Cargo.toml");
  await writeFile(FAKE, FAKE_SOURCE);
  await chmod(FAKE, 0o755);
  const tsLog = join(OUT, "ts-log.jsonl");
  const rustLog = join(OUT, "rust-log.jsonl");
  await writeFile(tsLog, "");
  await writeFile(rustLog, "");
  const cli = { executable: FAKE, version: "0.0.0-e2e", source: "system" as const };
  const makeOptions = (label: string, logPath: string, sessionPath: string) => ({
    extraEnv: () => ({ FAKE_PI_LOG: logPath, FAKE_PI_SESSION: sessionPath }),
    providerStateDirectory: join(OUT, `state-${label}`),
    mcpServers: () => [],
  });
  process.env.OPENBOT_PI_DAEMON = "0";
  const ts = await runScenario(
    "ts",
    (logPath, sessionPath) => new PiAgentClient(cli, makeOptions("ts", logPath, sessionPath)),
    tsLog,
    join(OUT, "session-ts.jsonl"),
  );
  delete process.env.OPENBOT_PI_DAEMON;
  const rust = await runScenario(
    "rust",
    (logPath, sessionPath) => new PiDaemonStateClient(binary, cli, makeOptions("rust", logPath, sessionPath)),
    rustLog,
    join(OUT, "session-rust.jsonl"),
  );
  const stripLabel = (scenario: Scenario) => ({ ...scenario, label: undefined });
  assert.deepEqual(stripLabel(rust), stripLabel(ts), "Rust Pi state scenario differs from the TS client scenario.");
  const report = { ok: true, binary, ts, rust, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(
    `${JSON.stringify({ ok: true, binary, scenariosEqual: true, notifications: ts.notifications })}\n`,
  );
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
