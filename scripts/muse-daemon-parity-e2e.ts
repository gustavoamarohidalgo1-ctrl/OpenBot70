import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isNumber, isString } from "@openbot/contracts/runtime-values";
import { resolveMuseDaemonBinary, spawnMuseConnection } from "../src/backend/muse-daemon-client";
import { isRecord } from "../src/backend/protocol";

const OUT = resolve(import.meta.dirname, "../.openbot-build/muse-daemon-parity-e2e");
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
  "let pendingStart = null;",
  "const lines = createInterface({ input: process.stdin });",
  "lines.on('close', () => process.exit(0));",
  "lines.on('line', (line) => {",
  "  if (!line.trim()) return;",
  "  const message = JSON.parse(line);",
  "  if (message.method === undefined) {",
  "    log({ dir: 'response', id: message.id ?? null });",
  "    if (message.id === 77 && pendingStart) {",
  "      const params = pendingStart;",
  "      pendingStart = null;",
  "      send({ jsonrpc: '2.0', id: params.id, result: { session: { sessionId: params.sessionId } } });",
  "    }",
  "    return;",
  "  }",
  "  const params = message.params ?? {};",
  "  log({ dir: 'request', method: message.method, id: message.id ?? null, hasCommandId: typeof params.commandId === 'string' });",
  "  if (message.method === 'initialize')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { schema: { version: 1, fingerprint: 'fake-fp' }, sessionDurability: 'durable', grantedCapabilities: ['sessionMcp'], experimentalApi: false, museHome: '/tmp/fake-muse-home', platformFamily: 'unix', platformOs: 'macos', serverInfo: { name: 'fake-muse', version: '0.0.0' }, userAgent: 'fake-muse' } });",
  "  else if (message.method === 'model/list')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { providerId: 'meta', models: [{ modelId: 'fake-1', displayLabel: 'Fake 1', providerId: 'meta', variants: ['low', 'high'] }] } });",
  "  else if (message.method === 'session/start') {",
  "    pendingStart = { id: message.id, sessionId: params.sessionId };",
  "    send({ jsonrpc: '2.0', id: 77, method: 'approval/request', params: { x: 1 } });",
  "  } else if (message.method === 'turn/start') {",
  "    const turnId = params.commandId;",
  "    send({ jsonrpc: '2.0', method: 'item/started', params: { sessionId: params.sessionId, viewCursor: 'c1', item: { itemId: 'item-1', kind: 'agentMessage', revision: 1, status: 'inProgress', turnId, text: '' } } });",
  "    send({ jsonrpc: '2.0', method: 'item/completed', params: { sessionId: params.sessionId, viewCursor: 'c2', item: { itemId: 'item-1', kind: 'agentMessage', revision: 2, status: 'completed', turnId, text: 'hola' } } });",
  "    send({ jsonrpc: '2.0', id: message.id, result: { turnId: params.commandId, commandId: params.commandId } });",
  "  } else if (message.id !== undefined)",
  "    send({ jsonrpc: '2.0', id: message.id, error: { code: -32001, message: 'overloaded fake', data: { kind: 'overloaded' } } });",
  "});",
  "",
].join("\n");

interface Scenario {
  label: string;
  schemaVersion: number;
  granted: string[];
  models: unknown;
  sessionMatches: boolean;
  serverRequest: { id: number | string; method: string } | null;
  turnAckMatches: boolean;
  notifications: string[];
  unknownError: { message: string; code: number | null; kind: string | null };
  diagnosticsJoined: string;
  log: unknown[];
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
  }
}

async function runScenario(label: string, daemon: boolean, logPath: string): Promise<Scenario> {
  process.env.OPENBOT_MUSE_DAEMON = daemon ? "1" : "0";
  const diagnostics: string[] = [];
  const notifications: string[] = [];
  const protocolErrors: string[] = [];
  let serverRequest: { id: number | string; method: string } | null = null;
  const handshake = spawnMuseConnection({
    command: FAKE,
    args: ["serve", "--trust-workspace", "--disable-sandbox"],
    env: { ...process.env, FAKE_MUSE_LOG: logPath },
    shutdownTimeoutMs: 10_000,
    onStderr: (chunk) => diagnostics.push(chunk),
  });
  try {
    const host = await handshake.initialize({
      clientInfo: { name: "openbot", version: "1" },
      capabilities: { requestedCapabilities: ["sessionMcp"] },
    });
    const connection = host.connection;
    connection.onNotification((notification) => {
      notifications.push(notification.method);
    });
    connection.onProtocolError((error) => protocolErrors.push(error.message));
    connection.onServerRequest(async (request) => {
      serverRequest = { id: request.id, method: request.method };
      return { ok: true };
    });
    const models = await connection.request("model/list", {});
    const sessionId = connection.mintCommandId();
    assert.match(sessionId, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const started = await connection.command(
      "session/start",
      { sessionId, config: {}, workspaceRoot: OUT, providerId: "meta", approvalMode: "promptUnmatched" },
      { maxAttempts: 1, commandId: sessionId },
    );
    await waitFor(() => serverRequest !== null, `${label} server request`);
    const turnId = connection.mintCommandId();
    const ack = await connection.command(
      "turn/start",
      { sessionId, input: [{ type: "text", text: "hola" }], workspaceRoots: [OUT], ifBusy: "queue" },
      { maxAttempts: 1, commandId: turnId },
    );
    await waitFor(() => notifications.includes("item/completed"), `${label} item/completed`);
    let unknownError: { message: string; code: number | null; kind: string | null } = {
      message: "",
      code: null,
      kind: null,
    };
    try {
      await connection.request("fake/unknown", {});
    } catch (error) {
      unknownError = {
        message: error instanceof Error ? error.message : String(error),
        code: isRecord(error) && isNumber(error.code) ? error.code : null,
        kind: isRecord(error) && isString(error.kind) ? error.kind : null,
      };
    }
    assert.deepEqual(protocolErrors, []);
    const logLines = (await readFile(logPath, "utf8")).trim().split("\n").filter(Boolean);
    const log = logLines.map((line) => JSON.parse(line));
    const startedRecord = isRecord(started) ? started : {};
    const sessionRecord = isRecord(startedRecord.session) ? startedRecord.session : {};
    return {
      label,
      schemaVersion: host.initializeResult.schema.version,
      granted: host.initializeResult.grantedCapabilities ?? [],
      models,
      sessionMatches: sessionRecord.sessionId === sessionId,
      serverRequest,
      turnAckMatches: isRecord(ack) && ack.turnId === turnId,
      notifications,
      unknownError,
      diagnosticsJoined: diagnostics.join(""),
      log,
    };
  } finally {
    await handshake.close().catch(() => undefined);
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
  const binary = resolveMuseDaemonBinary();
  assert.ok(binary, "openbot-muse binary not found; run cargo build --release --manifest-path native/Cargo.toml");
  await writeFile(FAKE, FAKE_SOURCE);
  await chmod(FAKE, 0o755);
  const tsLog = join(OUT, "ts-log.jsonl");
  const rustLog = join(OUT, "rust-log.jsonl");
  await writeFile(tsLog, "");
  await writeFile(rustLog, "");
  const ts = await runScenario("ts", false, tsLog);
  const rust = await runScenario("rust", true, rustLog);
  const stripLabel = (scenario: Scenario) => ({ ...scenario, label: undefined });
  assert.deepEqual(stripLabel(rust), stripLabel(ts), "Rust Muse daemon scenario differs from the SDK scenario.");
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
