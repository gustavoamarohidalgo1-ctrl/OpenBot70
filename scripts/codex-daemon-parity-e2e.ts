import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { AgentClient } from "../src/backend/agent-client";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { CodexDaemonClient, resolveCodexDaemonBinary } from "../src/backend/codex-daemon-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { decodeRecordResponse, getRecord, getString } from "../src/backend/protocol";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-daemon-parity-e2e");
const FAKE = join(OUT, "fake-codex.mjs");
const DEADLINE_MS = 20_000;

const FAKE_SOURCE = [
  "#!/usr/bin/env node",
  "import { appendFileSync } from 'node:fs';",
  "import { createInterface } from 'node:readline';",
  "const LOG = process.env.FAKE_CODEX_LOG;",
  "const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');",
  "const log = (entry) => { if (LOG) appendFileSync(LOG, JSON.stringify(entry) + '\\n'); };",
  "if (process.argv.includes('--version')) { process.stdout.write('codex-cli 0.0.0-e2e\\n'); process.exit(0); }",
  "process.stderr.write('fake codex ready\\nError: boom-e2e\\n{\\n  \"a\": 1\\n}\\n');",
  "const threadId = 'thread-e2e-1';",
  "const turnId = 'turn-e2e-1';",
  "function completeTurn() {",
  "  send({ method: 'item/completed', params: { threadId, turnId, item: { id: 'item-1', type: 'agentMessage', text: 'done' } } });",
  "  send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });",
  "}",
  "const lines = createInterface({ input: process.stdin });",
  "lines.on('line', (line) => {",
  "  const message = JSON.parse(line);",
  "  log({ dir: 'in', message });",
  "  if (message.method === undefined && message.id !== undefined) {",
  "    log({ dir: 'tool-result', id: message.id, result: message.result ?? null, error: message.error ?? null });",
  "    if (message.id === 99) completeTurn();",
  "    return;",
  "  }",
  "  if (message.id === undefined) return;",
  "  const params = message.params ?? {};",
  "  if (message.method === 'thread/start') send({ id: message.id, result: { thread: { id: threadId } } });",
  "  else if (message.method === 'thread/resume') send({ id: message.id, result: { thread: { id: params.threadId ?? threadId } } });",
  "  else if (message.method === 'turn/start') {",
  "    send({ id: message.id, result: { turn: { id: turnId } } });",
  "    send({ method: 'turn/started', params: { threadId, turn: { id: turnId, status: 'inProgress' } } });",
  "    send({ method: 'item/started', params: { threadId, turnId, item: { id: 'item-1', type: 'agentMessage' } } });",
  "    send({ id: 99, method: 'item/tool/call', params: { threadId, turnId, callId: 'call-1', namespace: 'openbot', tool: 'echo', arguments: { text: 'hola' } } });",
  "  }",
  "  else if (message.method === 'config/read') send({ id: message.id, result: { config: {} } });",
  "  else if (message.method === 'thread/backgroundTerminals/list') send({ id: message.id, result: { data: [] } });",
  "  else if (message.method === 'thread/unsubscribe') send({ id: message.id, result: { status: 'notSubscribed' } });",
  "  else send({ id: message.id, result: {} });",
  "});",
  "",
].join("\n");

interface Scenario {
  label: string;
  notifications: string[];
  diagnostics: string[];
  toolCalls: unknown[];
  threadId: string;
  turnId: string;
  background: boolean;
  log: unknown[];
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
  }
}

async function runScenario(label: string, client: AgentClient, logPath: string): Promise<Scenario> {
  const notifications: string[] = [];
  const diagnostics: string[] = [];
  const toolCalls: unknown[] = [];
  let completedStatus = "";
  client.on("notification", (notification) => {
    notifications.push(notification.method);
    if (notification.method === "turn/completed") {
      const params = notification.params;
      if (isDynamicRecord(params) && isDynamicRecord(params.turn) && isString(params.turn.status)) {
        completedStatus = params.turn.status;
      }
    }
  });
  client.on("diagnostic", (message) => diagnostics.push(message));
  client.on("request", (request) => {
    if (request.method === "item/tool/call") {
      toolCalls.push(request.params);
      client.respond(request.id, {
        contentItems: [{ type: "inputText", text: "echo-ok" }],
        success: true,
      });
    }
  });
  try {
    client.start();
    const started = await runCauseEffect(
      client.request("thread/start", { cwd: "/tmp", model: "gpt-e2e" }, decodeRecordResponse),
    );
    const threadId = getString(getRecord(started, "thread"), "id");
    assert.ok(threadId);
    await runCauseEffect(
      client.request("turn/start", { threadId, input: [{ type: "text", text: "hola" }] }, decodeRecordResponse),
    );
    await waitFor(() => completedStatus === "completed", `${label} turn completion`);
    const background = client.holdsBackgroundWork ? await runCauseEffect(client.holdsBackgroundWork(threadId)) : null;
    assert.equal(background, false);
    if (client.releaseThread) await runCauseEffect(client.releaseThread(threadId));
    const log = (await readFile(logPath, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    return {
      label,
      notifications,
      diagnostics,
      toolCalls,
      threadId,
      turnId: "turn-e2e-1",
      background: false,
      log,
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
  const binary = resolveCodexDaemonBinary();
  assert.ok(binary, "openbot-codex binary not found; run cargo build --release --manifest-path native/Cargo.toml");
  await writeFile(FAKE, FAKE_SOURCE);
  await chmod(FAKE, 0o755);
  const tsLog = join(OUT, "ts-log.jsonl");
  const rustLog = join(OUT, "rust-log.jsonl");
  await writeFile(tsLog, "");
  await writeFile(rustLog, "");
  const ts = await runScenario("ts", new CodexAppServerClient(FAKE, 30_000, { FAKE_CODEX_LOG: tsLog }), tsLog);
  const rust = await runScenario(
    "rust",
    new CodexDaemonClient(binary, FAKE, 30_000, { FAKE_CODEX_LOG: rustLog }),
    rustLog,
  );
  const stripLabel = (scenario: Scenario) => ({ ...scenario, label: undefined });
  assert.deepEqual(stripLabel(rust), stripLabel(ts), "Rust daemon scenario differs from the TS client scenario.");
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
