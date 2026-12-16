import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isString } from "@openbot/contracts/runtime-values";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MuseAgentClient } from "../src/backend/muse-client";
import { MuseDaemonStateClient, resolveMuseDaemonBinary } from "../src/backend/muse-daemon-client";
import { decodeRecordResponse, getRecord, getString, isRecord } from "../src/backend/protocol";

const OUT = resolve(import.meta.dirname, "../.openbot-build/muse-state-parity-e2e");
const FAKE = join(OUT, "fake-muse.mjs");
const DEADLINE_MS = 20_000;

const FAKE_SOURCE = [
  "#!/usr/bin/env node",
  "import { appendFileSync } from 'node:fs';",
  "import { createInterface } from 'node:readline';",
  "const LOG = process.env.FAKE_MUSE_LOG;",
  "const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');",
  "const log = (entry) => { if (LOG) appendFileSync(LOG, JSON.stringify(entry) + '\\n'); };",
  "process.stderr.write('fake muse ready\\n');",
  "let pendingTurn = null;",
  "let lastTurnId = null;",
  "function finishTurn(params) {",
  "  send({ jsonrpc: '2.0', method: 'item/delta', params: { sessionId: params.sessionId, viewCursor: 'c3', itemId: 'item-1', field: 'text', delta: 'ho' } });",
  "  send({ jsonrpc: '2.0', method: 'item/completed', params: { sessionId: params.sessionId, viewCursor: 'c4', item: { itemId: 'item-1', kind: 'agentMessage', revision: 2, status: 'completed', turnId: params.turnId, text: 'hola' } } });",
  "  send({ jsonrpc: '2.0', method: 'session/tokenUsage', params: { sessionId: params.sessionId, viewCursor: 'c5', turnId: params.turnId, cumulative: { promptTokens: 10, totalTokens: 12, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 } } });",
  "  send({ jsonrpc: '2.0', method: 'turn/completed', params: { sessionId: params.sessionId, viewCursor: 'c6', turnId: params.turnId, terminal: 'completed' } });",
  "}",
  "const lines = createInterface({ input: process.stdin });",
  "lines.on('close', () => process.exit(0));",
  "lines.on('line', (line) => {",
  "  if (!line.trim()) return;",
  "  const message = JSON.parse(line);",
  "  if (message.method === undefined) return;",
  "  const params = message.params ?? {};",
  "  log({ method: message.method, hasCommandId: typeof params.commandId === 'string' });",
  "  if (message.method === 'initialize')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { schema: { version: 1, fingerprint: 'fake-fp' }, sessionDurability: 'durable', grantedCapabilities: ['sessionMcp'], experimentalApi: false, museHome: '/tmp/fake', platformFamily: 'unix', platformOs: 'macos', serverInfo: { name: 'fake-muse', version: '0.0.0' }, userAgent: 'fake-muse' } });",
  "  else if (message.method === 'model/list')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { providerId: 'meta', models: [{ modelId: 'fake-1', displayLabel: 'Fake 1', providerId: 'meta', variants: ['low', 'high'] }] } });",
  "  else if (message.method === 'session/start' || message.method === 'session/resume')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { session: { sessionId: params.sessionId } } });",
  "  else if (message.method === 'turn/start') {",
  "    lastTurnId = params.commandId;",
  "    pendingTurn = { sessionId: params.sessionId, turnId: params.commandId };",
  "    send({ jsonrpc: '2.0', method: 'item/started', params: { sessionId: params.sessionId, viewCursor: 'c1', item: { itemId: 'item-1', kind: 'agentMessage', revision: 1, status: 'inProgress', turnId: params.commandId, text: '' } } });",
  "    send({ jsonrpc: '2.0', method: 'approval/requested', params: { sessionId: params.sessionId, viewCursor: 'c2', approvalId: 'ap1', currentRequirementId: { approvalId: 'ap1', sourceIndex: 0 }, availableChoices: [{ choiceId: 'deny1', decision: 'denied', scope: 'once' }, { choiceId: 'ok1', decision: 'approved', scope: 'once' }], subject: { kind: 'command', command: 'ls', path: 'x' } } });",
  "    send({ jsonrpc: '2.0', id: message.id, result: { turnId: params.commandId, commandId: params.commandId } });",
  "  } else if (message.method === 'approval/decide') {",
  "    log({ method: 'approval/decide:choice', choiceId: params.choiceId });",
  "    send({ jsonrpc: '2.0', id: message.id, result: { commandId: params.commandId } });",
  "    if (pendingTurn) { const turn = pendingTurn; pendingTurn = null; finishTurn(turn); }",
  "  } else if (message.method === 'session/read')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { session: { sessionId: params.sessionId }, history: { mode: 'snapshot', items: [{ itemId: 'item-u', kind: 'userMessage', revision: 1, status: 'completed', turnId: lastTurnId, text: 'hola' }, { itemId: 'item-1', kind: 'agentMessage', revision: 2, status: 'completed', turnId: lastTurnId, text: 'hola' }], snapshot: null } } });",
  "  else if (message.method === 'view/page')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { events: [], nextCursor: null } });",
  "  else if (message.method === 'session/compact') {",
  "    send({ jsonrpc: '2.0', method: 'item/started', params: { sessionId: params.sessionId, viewCursor: 'k1', item: { itemId: 'item-c', kind: 'compaction', revision: 1, status: 'inProgress', turnId: params.commandId } } });",
  "    send({ jsonrpc: '2.0', method: 'item/completed', params: { sessionId: params.sessionId, viewCursor: 'k2', item: { itemId: 'item-c', kind: 'compaction', revision: 2, status: 'completed', turnId: params.commandId, outcome: 'compacted' } } });",
  "    send({ jsonrpc: '2.0', id: message.id, result: { status: 'accepted', commandId: params.commandId } });",
  "  } else if (message.id !== undefined)",
  "    send({ jsonrpc: '2.0', id: message.id, result: {} });",
  "});",
  "",
].join("\n");

interface Scenario {
  label: string;
  models: unknown;
  notifications: string[];
  approvalParams: unknown;
  steerError: string;
  readTurns: unknown;
  history: unknown;
  compactCompleted: boolean;
  logMethods: string[];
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

async function runScenario(
  label: string,
  makeClient: (logPath: string) => AgentClient,
  logPath: string,
): Promise<Scenario> {
  const notifications: string[] = [];
  let approvalParams: unknown = null;
  let completedCount = 0;
  const client = makeClient(logPath);
  client.on("notification", (notification) => {
    const params = notification.params;
    if (notification.method === "turn/started" || notification.method === "turn/completed") {
      const turn = isRecord(params) ? getRecord(params, "turn") : {};
      notifications.push(`${notification.method}:${getString(turn, "status") ?? ""}`);
      if (notification.method === "turn/completed") completedCount += 1;
    } else if (notification.method === "item/started" || notification.method === "item/completed") {
      const item = isRecord(params) ? params.item : null;
      notifications.push(
        `${notification.method}:${isRecord(item) && isString(item.type) ? item.type : "?"}:${itemText(item)}`,
      );
    } else if (notification.method === "item/agentMessage/delta") {
      notifications.push(`${notification.method}:${isRecord(params) && isString(params.delta) ? params.delta : ""}`);
    } else if (notification.method === "openbot/usage") {
      notifications.push("openbot/usage");
    } else {
      notifications.push(notification.method);
    }
  });
  client.on("request", (request) => {
    if (request.method === "item/commandExecution/requestApproval") {
      approvalParams = {
        command: isRecord(request.params) ? request.params.command : null,
        reason: isRecord(request.params) ? request.params.reason : null,
      };
      client.respond(request.id, { decision: "accept" });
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
      model: "default",
    });
    const threadId = getString(getRecord(started, "thread"), "id") ?? "";
    assert.ok(threadId);
    await request("turn/start", { threadId, input: [{ type: "text", text: "hola" }] });
    await waitFor(() => completedCount >= 1, `${label} first turn`);
    let steerError = "";
    try {
      await request("turn/steer", { threadId, input: [{ type: "text", text: "more" }] });
    } catch (error) {
      steerError = error instanceof Error ? error.message : String(error);
      const nested = isRecord(error) && error.cause instanceof Error ? error.cause : null;
      if (nested) steerError = nested.message;
    }
    const read = await request("thread/read", { threadId, includeTurns: true });
    const threadRecord = getRecord(read, "thread") ?? {};
    const readTurns = (Array.isArray(threadRecord.turns) ? threadRecord.turns : []).map((turn) => {
      const record = isRecord(turn) ? turn : {};
      const items = Array.isArray(record.items) ? record.items : [];
      return {
        status: typeof record.status === "string" ? record.status : null,
        items: items.map((item) => ({
          type: isRecord(item) && isString(item.type) ? item.type : "?",
          text: itemText(item),
        })),
      };
    });
    const history: unknown[] = [];
    if (client.readHistory) {
      await runCauseEffect(
        client.readHistory({ threadId, items: "full" }, (fragment) => EffectSyncTrue(fragment, history)),
      );
    }
    await request("thread/compact/start", { threadId });
    await waitFor(() => completedCount >= 2, `${label} compact turn`);
    const logLines = (await readFile(logPath, "utf8")).trim().split("\n").filter(Boolean);
    const logMethods = logLines.map((line) => {
      const entry = JSON.parse(line);
      return isRecord(entry) && isString(entry.method) ? entry.method : "?";
    });
    return {
      label,
      models: getRecord(models, "data"),
      notifications,
      approvalParams,
      steerError,
      readTurns,
      history,
      compactCompleted: completedCount >= 2,
      logMethods,
    };
  } finally {
    await runCauseEffect(client.stop()).catch(() => undefined);
  }
}

import { Effect } from "effect";

function EffectSyncTrue(
  fragment: { turnId: string; status?: string; items: unknown[]; complete: boolean },
  sink: unknown[],
) {
  sink.push({
    status: fragment.status ?? null,
    items: fragment.items.map((item) => ({
      type: isRecord(item) && isString(item.type) ? item.type : "?",
      text: itemText(item),
    })),
  });
  return Effect.succeed(true);
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  if (process.platform === "win32") {
    const report = { ok: true, skipped: "win32 fake executable needs a shell wrapper" };
    await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return;
  }
  const binary = resolveMuseDaemonBinary();
  assert.ok(binary, "openbot-muse binary not found; run cargo build --release --manifest-path native/Cargo.toml");
  await writeFile(FAKE, FAKE_SOURCE);
  await chmod(FAKE, 0o755);
  const tsLog = join(OUT, "ts-log.jsonl");
  const rustLog = join(OUT, "rust-log.jsonl");
  await writeFile(tsLog, "");
  await writeFile(rustLog, "");
  const makeOptions = (logPath: string) => ({
    apiKey: () => null,
    requestTimeoutMs: 30_000,
    env: { ...process.env, FAKE_MUSE_LOG: logPath },
  });
  process.env.OPENBOT_MUSE_DAEMON = "0";
  const ts = await runScenario(
    "ts",
    (logPath) =>
      new MuseAgentClient({ executable: FAKE, version: "0.0.0-e2e", source: "system" }, makeOptions(logPath)),
    tsLog,
  );
  delete process.env.OPENBOT_MUSE_DAEMON;
  const rust = await runScenario(
    "rust",
    (logPath) =>
      new MuseDaemonStateClient(
        binary,
        { executable: FAKE, version: "0.0.0-e2e", source: "system" },
        makeOptions(logPath),
      ),
    rustLog,
  );
  const stripLabel = (scenario: Scenario) => ({ ...scenario, label: undefined });
  assert.deepEqual(stripLabel(rust), stripLabel(ts), "Rust Muse state scenario differs from the TS client scenario.");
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
