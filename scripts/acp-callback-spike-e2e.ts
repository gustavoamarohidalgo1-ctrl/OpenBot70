import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { AcpConnection, type AcpConnectionOptions, type AcpTransport } from "../src/backend/acp-connection";
import { AcpDaemonConnection, resolveAcpDaemonBinary } from "../src/backend/acp-daemon-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { isRecord } from "../src/backend/protocol";

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-callback-spike-e2e");
const FAKE = join(OUT, "fake-acp.mjs");
const FAKE_SOURCE = [
  "#!/usr/bin/env node",
  "import { appendFileSync } from 'node:fs';",
  "import { createInterface } from 'node:readline';",
  "const LOG = process.env.FAKE_ACP_LOG;",
  "const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');",
  "const log = (entry) => { if (LOG) appendFileSync(LOG, JSON.stringify(entry) + '\\n'); };",
  "let promptId = null;",
  "let permOutcome = '';",
  "const lines = createInterface({ input: process.stdin });",
  "lines.on('line', (line) => {",
  "  if (!line.trim()) return;",
  "  const message = JSON.parse(line);",
  "  if (message.method === undefined) {",
  "    log({ dir: 'response', id: message.id ?? null, result: message.result ?? null });",
  "    if (message.id === 77) {",
  "      permOutcome = message.result?.outcome?.optionId ?? '?';",
  "      send({ jsonrpc: '2.0', id: 78, method: 'elicitation/create', params: { sessionId: 'sess-e2e', message: 'Enter code', mode: 'form', requestedSchema: { type: 'object', properties: { code: { type: 'string', title: 'Code' } } } } });",
  "    } else if (message.id === 78) {",
  "      const code = message.result?.content?.code ?? '?';",
  "      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-e2e', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'perm:' + permOutcome + ' code:' + code } } } });",
  "      send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });",
  "    }",
  "    return;",
  "  }",
  "  log({ dir: 'request', method: message.method, id: message.id ?? null });",
  "  if (message.method === 'initialize')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [], agentInfo: { name: 'fake-acp', version: '0.0.0' } } });",
  "  else if (message.method === 'session/new')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { sessionId: 'sess-e2e' } });",
  "  else if (message.method === 'session/prompt') {",
  "    promptId = message.id;",
  "    send({ jsonrpc: '2.0', id: 77, method: 'session/request_permission', params: { sessionId: 'sess-e2e', toolCall: { toolCallId: 'tc1', title: 'Run ls', kind: 'execute', status: 'pending', rawInput: { command: 'ls' } }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } });",
  "  } else if (message.id !== undefined)",
  "    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'method not found' } });",
  "});",
  "",
].join("\n");

interface Scenario {
  label: string;
  stopReason: string;
  updates: string[];
  captures: string[];
  stubCalls: number;
  outcomes: unknown[];
}

async function runScenario(
  label: string,
  makeTransport: (options: AcpConnectionOptions, stub: { calls: number }) => AcpTransport,
  logPath: string,
): Promise<Scenario> {
  const updates: string[] = [];
  const captures: string[] = [];
  const stub = { calls: 0 };
  const options: AcpConnectionOptions = {
    provider: "opencode",
    cli: { executable: FAKE, version: "0.0.0-e2e", source: "system" },
    argv: ["acp"],
    env: { FAKE_ACP_LOG: logPath },
    label: () => "FakeACP",
    redact: (text) => text,
    diagnostic: () => undefined,
    exit: () => undefined,
    client: () => ({
      sessionUpdate: async (params) => {
        if (params.update.sessionUpdate === "agent_message_chunk" && params.update.content.type === "text") {
          updates.push(params.update.content.text);
        }
      },
      requestPermission: async (params) => {
        stub.calls += 1;
        captures.push(`permission:${params.toolCall.title}`);
        return { outcome: { outcome: "selected", optionId: "allow" } };
      },
      createElicitation: async (params) => {
        stub.calls += 1;
        captures.push(`elicitation:${params.message}`);
        return { action: "accept", content: { code: "1234" } };
      },
      readTextFile: async () => {
        throw new Error("not available");
      },
      writeTextFile: async () => {
        throw new Error("not available");
      },
      createTerminal: async () => {
        throw new Error("not available");
      },
      terminalOutput: async () => ({ output: "", truncated: false }),
      releaseTerminal: async () => ({}),
      waitForTerminalExit: async () => ({ exitCode: null, signal: null }),
    }),
  };
  const transport = makeTransport(options, stub);
  try {
    transport.start();
    const connection = transport.requireConnection();
    await connection.initialize({
      protocolVersion: 1,
      clientCapabilities: { elicitation: { form: {} } },
    });
    const session = await connection.newSession({ cwd: OUT, mcpServers: [] });
    const prompted = await connection.prompt({
      sessionId: session.sessionId,
      prompt: [{ type: "text", text: "hola" }],
    });
    const logLines = (await readFile(logPath, "utf8")).trim().split("\n").filter(Boolean);
    const outcomes = logLines
      .map((line) => JSON.parse(line))
      .filter((entry) => isRecord(entry) && entry.dir === "response")
      .map((entry) => entry.result);
    return {
      label,
      stopReason: prompted.stopReason,
      updates,
      captures,
      stubCalls: stub.calls,
      outcomes,
    };
  } finally {
    await runCauseEffect(transport.stop(Effect.void)).catch(() => undefined);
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
  const binary = resolveAcpDaemonBinary();
  assert.ok(binary, "openbot-acp binary not found; run cargo build --release --manifest-path native/Cargo.toml");
  await writeFile(FAKE, FAKE_SOURCE);
  await chmod(FAKE, 0o755);
  const tsLog = join(OUT, "ts-log.jsonl");
  const rustLog = join(OUT, "rust-log.jsonl");
  await writeFile(tsLog, "");
  await writeFile(rustLog, "");
  const ts = await runScenario("ts", (options) => new AcpConnection(options), tsLog);
  const rust = await runScenario(
    "rust",
    (options, stub) =>
      new AcpDaemonConnection(binary, options, async (method, _params) => {
        if (method === "session/request_permission") {
          stub.calls += 100;
          return { outcome: { outcome: "selected", optionId: "allow" } };
        }
        if (method === "elicitation/create") {
          stub.calls += 100;
          return { action: "accept", content: { code: "1234" } };
        }
        throw new Error(`method not found: ${method}`);
      }),
    rustLog,
  );
  assert.equal(
    ts.stubCalls,
    2,
    `TS transport should call the client stub twice: ${JSON.stringify({ captures: ts.captures, updates: ts.updates, outcomes: ts.outcomes })}`,
  );
  assert.equal(rust.stubCalls, 200, "daemon callbacks should replace the client stub");
  const strip = (scenario: Scenario) => ({
    stopReason: scenario.stopReason,
    updates: scenario.updates,
    outcomes: scenario.outcomes,
  });
  assert.deepEqual(strip(rust), strip(ts), "callback spike outcomes differ");
  assert.deepEqual(rust.updates, ["perm:allow code:1234"]);
  const report = { ok: true, binary, ts, rust, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, binary, scenariosEqual: true, updates: ts.updates })}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
