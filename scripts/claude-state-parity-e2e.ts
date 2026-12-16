import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AgentClient } from "../src/backend/agent-client";
import { ClaudeAgentClient, createClaudeAgentClient } from "../src/backend/claude-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { decodeRecordResponse, getArray, getRecord, getString, isRecord } from "../src/backend/protocol";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-state-parity-e2e");
const FAKE = join(OUT, "fake-claude.mjs");
const DEADLINE_MS = 30_000;

const FAKE_SOURCE = [
  "#!/usr/bin/env node",
  "import { appendFileSync } from 'node:fs';",
  "import { createInterface } from 'node:readline';",
  "const LOG = process.env.FAKE_CLAUDE_LOG;",
  "const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');",
  "const log = (entry) => { if (LOG) appendFileSync(LOG, JSON.stringify(entry) + '\\n'); };",
  "if (process.argv.includes('auth')) {",
  "  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'fake@example.com' }) + '\\n');",
  "  process.exit(0);",
  "}",
  "const sessionArgIndex = process.argv.indexOf('--session-id');",
  "const resumeArgIndex = process.argv.indexOf('--resume');",
  "const sessionId = sessionArgIndex >= 0 ? process.argv[sessionArgIndex + 1] : resumeArgIndex >= 0 ? process.argv[resumeArgIndex + 1] : 'fake-session';",
  "send({ type: 'system', subtype: 'init', session_id: sessionId, cwd: process.cwd(), tools: [], model: 'fake-model-1' });",
  "const waiters = new Map();",
  "let pendingCancel = false;",
  "function waitControl(id) { return new Promise((resolve) => waiters.set(id, resolve)); }",
  "function controlOk(id, response = {}) { send({ type: 'control_response', response: { subtype: 'success', request_id: id, response } }); }",
  "let msgCounter = 0;",
  "function assistant(content, extra = {}) {",
  "  msgCounter += 1;",
  "  send({ type: 'assistant', uuid: 'uuid-msg-' + msgCounter, message: { id: extra.id || 'msg-' + msgCounter, type: 'message', role: 'assistant', model: 'fake-model-1', content, stop_reason: extra.stop_reason ?? null }, parent_tool_use_id: null, session_id: sessionId });",
  "}",
  "function delta(text, index = 0) {",
  "  send({ type: 'stream_event', event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text } }, session_id: sessionId });",
  "}",
  "function toolResult(toolUseId, content, isError = false) {",
  "  send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content, is_error: isError }] }, parent_tool_use_id: null, session_id: sessionId });",
  "}",
  "function result(text) {",
  "  send({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, num_turns: 1, result: text, session_id: sessionId, total_cost_usd: 0.5, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2, cache_creation_input_tokens: 1 }, modelUsage: { 'fake-model-1': { inputTokens: 13, outputTokens: 5, cacheReadInputTokens: 2, cacheCreationInputTokens: 1, costUSD: 0.5 } } });",
  "}",
  "const MODELS = [",
  "  { value: 'fake-model-1', displayName: 'Fake 1', resolvedModel: 'fake-model-1', supportedEffortLevels: ['medium', 'high'], supportsEffort: true, supportsFastMode: true },",
  "  { value: 'fake-model-2', displayName: 'Fake 2', resolvedModel: 'fake-model-2', supportedEffortLevels: [], supportsEffort: false },",
  "];",
  "const lines = createInterface({ input: process.stdin });",
  "lines.on('line', async (line) => {",
  "  if (!line.trim()) return;",
  "  const record = JSON.parse(line);",
  "  log({ dir: 'in', record });",
  "  if (record.type === 'control_response') {",
  "    const resolve = waiters.get(record.response?.request_id);",
  "    if (resolve) { waiters.delete(record.response.request_id); resolve(record.response.response); }",
  "    return;",
  "  }",
  "  if (record.type === 'control_request') {",
  "    const request = record.request ?? {};",
  "    const id = record.request_id;",
  "    if (request.subtype === 'initialize') controlOk(id, { models: MODELS, commands: [], agents: [], account: { email: 'fake@example.com' } });",
  "    else if (request.subtype === 'get_usage') controlOk(id, { rate_limits_available: true, rate_limits: { five_hour: { utilization: 10, resets_at: '2026-12-08T20:00:00.000Z' }, seven_day: { utilization: 20, resets_at: '2026-12-15T20:00:00.000Z' } } });",
  "    else if (request.subtype === 'interrupt') {",
  "      controlOk(id, {});",
  "      if (pendingCancel) { pendingCancel = false; send({ type: 'result', subtype: 'error_user_cancelled', is_error: true, terminal_reason: 'aborted_streaming', errors: ['Interrupted'], session_id: sessionId }); }",
  "    } else if (request.subtype === 'can_use_tool' || request.subtype === 'elicitation') {",
  "      /* handled by host responses in tests below via waiters */",
  "      const pending = waiters.get(id);",
  "      if (!pending) controlOk(id, request.subtype === 'can_use_tool' ? { behavior: 'allow', updatedInput: request.input ?? {} } : { action: 'cancel' });",
  "    } else controlOk(id, {});",
  "    return;",
  "  }",
  "  if (record.type === 'user') {",
  "    const content = record.message?.content;",
  "    const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => part.text ?? '').join('') : '';",
  "    if (text.includes('ask-me')) {",
  "      const input = { questions: [{ question: 'Continue?', header: 'Confirm', options: [{ label: 'Yes', description: 'yes' }, { label: 'No', description: 'no' }] }] };",
  "      assistant([{ type: 'tool_use', id: 'tq1', name: 'AskUserQuestion', input }], { stop_reason: 'tool_use' });",
  "      send({ type: 'control_request', request_id: 'ctl-ask', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input, tool_use_id: 'tq1' } });",
  "      const answer = await waitControl('ctl-ask');",
  "      log({ dir: 'can_use_tool_answer', result: answer });",
  "      toolResult('tq1', 'Yes');",
  "      assistant([{ type: 'text', text: 'after-ask' }]);",
  "      result('after-ask');",
  "    } else if (text.includes('plan-me')) {",
  "      const input = { plan: 'Step 1' };",
  "      assistant([{ type: 'tool_use', id: 'tp1', name: 'ExitPlanMode', input }], { stop_reason: 'tool_use' });",
  "      send({ type: 'control_request', request_id: 'ctl-plan', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input, tool_use_id: 'tp1' } });",
  "      const answer = await waitControl('ctl-plan');",
  "      log({ dir: 'can_use_tool_answer', result: answer });",
  "      assistant([{ type: 'text', text: 'planned' }]);",
  "      result('planned');",
  "    } else if (text.includes('elicit-me')) {",
  "      send({ type: 'control_request', request_id: 'ctl-elicit', request: { subtype: 'elicitation', serverName: 'srv', message: 'Need input', requestedSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] } } });",
  "      const answer = await waitControl('ctl-elicit');",
  "      log({ dir: 'elicitation_answer', result: answer });",
  "      assistant([{ type: 'text', text: 'elicited' }]);",
  "      result('elicited');",
  "    } else if (text.includes('tool-me')) {",
  "      assistant([{ type: 'tool_use', id: 'tc1', name: 'Bash', input: { command: 'ls' } }], { stop_reason: 'tool_use' });",
  "      send({ type: 'control_request', request_id: 'ctl-tool', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'tc1' } });",
  "      const answer = await waitControl('ctl-tool');",
  "      log({ dir: 'can_use_tool_answer', result: answer });",
  "      toolResult('tc1', 'file.txt');",
  "      assistant([{ type: 'text', text: 'done' }]);",
  "      result('done');",
  "    } else if (text.includes('cancel-me')) {",
  "      pendingCancel = true;",
  "      delta('ho');",
  "    } else if (text.includes('/compact')) {",
  "      assistant([{ type: 'text', text: 'compacted' }]);",
  "      result('compacted');",
  "    } else {",
  "      delta('ho');",
  "      delta('la');",
  "      assistant([{ type: 'text', text: 'hola' }]);",
  "      result('hola');",
  "    }",
  "  }",
  "});",
  "",
].join("\n");

interface Scenario {
  label: string;
  models: unknown;
  account: unknown;
  ratePrimaryUsed: unknown;
  notifications: string[];
  completedStatuses: string[];
  logSummary: string[];
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
  }
}

async function waitLogContains(logPath: string, needle: string, label: string): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  while (Date.now() < deadline) {
    try {
      const content = await readFile(logPath, "utf8");
      if (content.includes(needle)) return;
    } catch {}
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

interface NormalizedModel {
  model: string | null;
  displayName: string | null;
  defaultReasoningEffort: string | null;
  efforts: Array<string | null>;
  fast: boolean;
}

function normalizeModels(data: unknown): NormalizedModel[] {
  if (!Array.isArray(data)) return [];
  return data.map((model) => {
    const record = isRecord(model) ? model : {};
    return {
      model: getString(record, "model"),
      displayName: getString(record, "displayName"),
      defaultReasoningEffort: getString(record, "defaultReasoningEffort"),
      efforts: getArray(record, "supportedReasoningEfforts").map((entry) =>
        isRecord(entry) ? getString(entry, "reasoningEffort") : null,
      ),
      fast: Array.isArray(record.serviceTiers),
    };
  });
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

async function runScenario(
  label: string,
  makeClient: (logPath: string) => AgentClient,
  logPath: string,
): Promise<Scenario> {
  const notifications: string[] = [];
  const completedStatuses: string[] = [];
  const client = makeClient(logPath);
  client.on("notification", (notification) => {
    const params = isRecord(notification.params) ? notification.params : {};
    if (notification.method === "turn/completed") {
      completedStatuses.push(getString(getRecord(params, "turn"), "status") ?? "");
    }
    if (notification.method === "item/started" || notification.method === "item/completed") {
      const item = isRecord(params.item) ? params.item : {};
      const itemType = getString(item, "type") ?? "?";
      const itemText = getString(item, "text") ?? "";
      if (itemType === "agentMessage" && (notification.method === "item/started" || itemText === "")) return;
      notifications.push(
        `${notification.method}:${itemType}:${itemText}:${getString(item, "name") ?? getString(item, "tool") ?? ""}:${getString(item, "status") ?? ""}:${getString(item, "command") ?? ""}:${getString(item, "output") ?? ""}`,
      );
    } else if (
      notification.method === "item/agentMessage/delta" ||
      notification.method === "item/reasoning/summaryTextDelta"
    ) {
      return;
    } else if (notification.method === "error") {
      notifications.push(
        `error:${getString(params, "message") ?? getString(getRecord(params, "error"), "message") ?? ""}`,
      );
    } else if (notification.method === "openbot/usage") {
      notifications.push("usage");
    } else if (notification.method === "turn/started" || notification.method === "turn/completed") {
      notifications.push(`${notification.method}:${getString(getRecord(params, "turn"), "status") ?? ""}`);
    }
  });
  client.on("request", (request) => {
    const params = isRecord(request.params) ? request.params : {};
    if (request.method === "item/tool/requestUserInput") {
      const questions = getArray(params, "questions").filter(isRecord);
      const first = questions[0] ?? {};
      const questionId = getString(first, "id") ?? "question-0";
      const options = getArray(first, "options").filter(isRecord);
      const answer = getString(options[0], "label") ?? "";
      client.respond(request.id, { answers: { [questionId]: { answers: [answer] } } });
    } else if (request.method === "mcpServer/elicitation/request") {
      client.respond(request.id, { action: "accept", content: { code: "1234" } });
    } else if (request.method.includes("requestApproval")) {
      client.respond(request.id, { decision: "accept", behavior: "allow" });
    }
  });
  try {
    client.start();
    const request = (method: string, params: unknown) =>
      runCauseEffect(client.request(method, params, decodeRecordResponse));
    await request("initialize", {});
    const account = await request("account/read", {});
    const rateLimits = await request("account/rateLimits/read", {});
    const rateRecord = getRecord(rateLimits, "rateLimits") ?? {};
    const models = await request("model/list", {});
    const started = await request("thread/start", {
      cwd: OUT,
      model: "fake-model-1",
      effort: "high",
      dynamicTools: [],
    });
    const threadId = getString(getRecord(started, "thread"), "id") ?? "";
    assert.ok(threadId, `${label} thread`);
    const turn = (turnId: string, text: string) =>
      request("turn/start", {
        threadId,
        clientTurnId: turnId,
        clientUserMessageId: turnId,
        input: [{ type: "text", text }],
      });
    const waitCompleted = (count: number) => waitFor(() => completedStatuses.length >= count, `${label} turn ${count}`);
    await turn("11111111-1111-4111-8111-111111111111", "ask-me");
    await waitCompleted(1);
    await turn("22222222-2222-4222-8222-222222222222", "plan-me");
    await waitCompleted(2);
    await turn("33333333-3333-4333-8333-333333333333", "elicit-me");
    await waitCompleted(3);
    await turn("44444444-4444-4444-8444-444444444444", "tool-me");
    await waitCompleted(4);
    await turn("55555555-5555-4555-8555-555555555555", "cancel-me");
    await waitLogContains(logPath, "cancel-me", `${label} cancel prompt`);
    await request("turn/interrupt", {
      threadId,
      turnId: completedStatuses.length >= 0 ? "55555555-5555-4555-8555-555555555555" : "",
    });
    await waitCompleted(5);
    await request("thread/compact/start", { threadId });
    await waitCompleted(6);
    const logLines = (await readFile(logPath, "utf8")).trim().split("\n").filter(Boolean);
    const logSummary: string[] = [];
    for (const line of logLines) {
      const parsed = JSON.parse(line);
      const entry = isRecord(parsed) ? parsed : {};
      if (entry.dir === "can_use_tool_answer" || entry.dir === "elicitation_answer") {
        logSummary.push(`${String(entry.dir)}:${stableStringify(entry.result ?? null)}`);
        continue;
      }
      if (entry.dir !== "in" || !isRecord(entry.record)) continue;
      const record = entry.record;
      if (record.type === "control_request") {
        const req = isRecord(record.request) ? record.request : {};
        const subtype = getString(req, "subtype") ?? "";
        if (["set_model", "apply_flag_settings", "set_permission_mode", "interrupt"].includes(subtype))
          logSummary.push(`ctl:${subtype}:${stableStringify(req)}`);
      } else if (record.type === "user") {
        const content = getRecord(record, "message")?.content;
        const text =
          typeof content === "string"
            ? content
            : Array.isArray(content)
              ? content.map((part) => (isRecord(part) ? (getString(part, "text") ?? "") : "")).join("")
              : "";
        if (text) logSummary.push(`user:${text.slice(0, 40)}`);
      }
    }
    return {
      label,
      models: normalizeModels(getRecord(models, "data")),
      account: getRecord(account, "account"),
      ratePrimaryUsed: isRecord(rateRecord.primary) ? (rateRecord.primary.usedPercent ?? null) : null,
      notifications,
      completedStatuses,
      logSummary,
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
  await writeFile(FAKE, FAKE_SOURCE);
  await chmod(FAKE, 0o755);
  const tsLog = join(OUT, "ts-log.jsonl");
  const rustLog = join(OUT, "rust-log.jsonl");
  await writeFile(tsLog, "");
  await writeFile(rustLog, "");
  const cli = { executable: FAKE, version: "2.0.0", source: "system" as const };
  const makeArgs = (label: string, logPath: string) =>
    [
      cli,
      undefined,
      undefined,
      30_000,
      () => [],
      undefined,
      undefined,
      undefined,
      join(OUT, `state-${label}`),
      () => ({ FAKE_CLAUDE_LOG: logPath }),
    ] as const;
  process.env.OPENBOT_CLAUDE_DAEMON = "0";
  const ts = await runScenario("ts", (logPath) => new ClaudeAgentClient(...makeArgs("ts", logPath)), tsLog);
  delete process.env.OPENBOT_CLAUDE_DAEMON;
  process.env.OPENBOT_CLAUDE_STATE = "1";
  const rust = await runScenario("rust", (logPath) => createClaudeAgentClient(...makeArgs("rust", logPath)), rustLog);
  delete process.env.OPENBOT_CLAUDE_STATE;
  const stripLabel = (scenario: Scenario) => ({ ...scenario, label: undefined });
  assert.deepEqual(stripLabel(rust), stripLabel(ts), "Rust Claude state scenario differs from the TS SDK scenario.");
  const report = { ok: true, ts, rust, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, scenariosEqual: true, notifications: ts.notifications })}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
