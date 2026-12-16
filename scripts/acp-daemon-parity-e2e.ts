import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isString } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { AcpConnection, type AcpConnectionOptions, type AcpTransport } from "../src/backend/acp-connection";
import { AcpDaemonConnection, resolveAcpDaemonBinary } from "../src/backend/acp-daemon-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { isRecord } from "../src/backend/protocol";

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-daemon-parity-e2e");
const FAKE = join(OUT, "fake-acp.mjs");
const DEADLINE_MS = 20_000;

const FAKE_SOURCE = [
  "#!/usr/bin/env node",
  "import { appendFileSync } from 'node:fs';",
  "import { createInterface } from 'node:readline';",
  "const LOG = process.env.FAKE_ACP_LOG;",
  "const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');",
  "const log = (entry) => { if (LOG) appendFileSync(LOG, JSON.stringify(entry) + '\\n'); };",
  "process.stderr.write('fake acp ready\\nFATAL ERROR: boom\\n{\\n  \"x\": 2\\n}\\n');",
  "const lines = createInterface({ input: process.stdin });",
  "lines.on('line', (line) => {",
  "  if (!line.trim()) return;",
  "  const message = JSON.parse(line);",
  "  log({ method: message.method ?? null, id: message.id ?? null });",
  "  if (message.method === undefined) return;",
  "  if (message.method === 'initialize')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [], agentInfo: { name: 'fake-acp', version: '0.0.0' } } });",
  "  else if (message.method === 'session/new')",
  "    send({ jsonrpc: '2.0', id: message.id, result: { sessionId: 'sess-e2e' } });",
  "  else if (message.method === 'session/prompt') {",
  "    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-e2e', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hola' } } } });",
  "    send({ jsonrpc: '2.0', id: message.id, result: { stopReason: 'end_turn' } });",
  "  } else if (message.id !== undefined)",
  "    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'method not found' } });",
  "});",
  "",
].join("\n");

interface Scenario {
  label: string;
  agentName: string;
  sessionId: string;
  stopReason: string;
  updates: string[];
  diagnostics: string[];
  peeks: string[];
  unknownError: string;
  endMessage: string;
  logMethods: string[];
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
  }
}

async function runScenario(
  label: string,
  makeTransport: (options: AcpConnectionOptions) => AcpTransport,
  logPath: string,
): Promise<Scenario> {
  const diagnostics: string[] = [];
  const peeks: string[] = [];
  const updates: string[] = [];
  const transport = makeTransport({
    provider: "opencode",
    cli: { executable: FAKE, version: "0.0.0-e2e", source: "system" },
    argv: ["acp"],
    env: { FAKE_ACP_LOG: logPath },
    label: () => "FakeACP",
    redact: (text) => text,
    peek: (message) => {
      if (isRecord(message) && isString(message.method)) peeks.push(message.method);
    },
    diagnostic: (message, origin) =>
      diagnostics.push(`${origin.stderr ? "stderr:" : ""}${origin.duringStop ? "stop:" : ""}${message}`),
    exit: () => undefined,
    client: () => ({
      sessionUpdate: async (params) => {
        const update = params.update;
        if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
          updates.push(update.content.text);
        }
      },
      requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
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
  });
  try {
    transport.start();
    const connection = transport.requireConnection();
    const initialized = await connection.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await connection.newSession({ cwd: OUT, mcpServers: [] });
    const prompted = await connection.prompt({
      sessionId: session.sessionId,
      prompt: [{ type: "text", text: "hola" }],
    });
    await waitFor(() => diagnostics.some((entry) => entry.includes("FATAL ERROR")), `${label} diagnostics`);
    let unknownError = "";
    try {
      await connection.extMethod("fake/unknown", {});
    } catch (error) {
      unknownError = error instanceof Error ? error.message : String(error);
    }
    await runCauseEffect(transport.stop(Effect.void));
    const endedError = await runCauseEffect(
      transport.explainEnd(new Error("ACP connection closed"), transport.ended, true),
    );
    const endMessage = endedError instanceof Error ? endedError.message : String(endedError);
    const logLines = (await readFile(logPath, "utf8")).trim().split("\n").filter(Boolean);
    const logMethods = logLines.map((line) => {
      const entry = JSON.parse(line);
      return isRecord(entry) && isString(entry.method) ? entry.method : "?";
    });
    return {
      label,
      agentName: initialized.agentInfo?.name ?? "",
      sessionId: session.sessionId,
      stopReason: prompted.stopReason,
      updates,
      diagnostics,
      peeks,
      unknownError,
      endMessage,
      logMethods,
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
  const rust = await runScenario("rust", (options) => new AcpDaemonConnection(binary, options), rustLog);
  const stripLabel = (scenario: Scenario) => ({ ...scenario, label: undefined });
  assert.deepEqual(
    stripLabel(rust),
    stripLabel(ts),
    "Rust ACP daemon scenario differs from the TS connection scenario.",
  );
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
