import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { PiDaemonRpc, resolvePiDaemonBinary } from "../src/backend/pi-daemon-client";
import { PiRpc, type PiRpcTransport } from "../src/backend/pi-rpc";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-daemon-parity-e2e");
const FAKE = join(OUT, "fake-pi.mjs");
const DEADLINE_MS = 20_000;

const FAKE_SOURCE = [
  "#!/usr/bin/env node",
  "import { appendFileSync } from 'node:fs';",
  "import { createInterface } from 'node:readline';",
  "const LOG = process.env.FAKE_PI_LOG;",
  "const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');",
  "const log = (entry) => { if (LOG) appendFileSync(LOG, JSON.stringify(entry) + '\\n'); };",
  "process.stderr.write('pi diag one\\n{\\n  \"x\": 2\\n}\\n');",
  "process.stdout.write('not json at all\\n');",
  "const lines = createInterface({ input: process.stdin });",
  "lines.on('line', (line) => {",
  "  if (!line.trim()) return;",
  "  const record = JSON.parse(line);",
  "  log({ dir: 'in', record });",
  "  if (record.type === 'get_state' && typeof record.id === 'string')",
  "    send({ type: 'response', id: record.id, success: true, data: { sessionId: 'sess-e2e', messageCount: 2 } });",
  "  else if (record.type === 'boom' && typeof record.id === 'string')",
  "    send({ type: 'response', id: record.id, success: false, error: 'fake failure' });",
  "  else if (record.type === 'prompt') {",
  "    send({ type: 'agent_start' });",
  "    send({ type: 'agent_end', messages: [] });",
  "    if (typeof record.id === 'string') send({ type: 'response', id: record.id, success: true, data: { ok: true } });",
  "  }",
  "});",
  "",
].join("\n");

interface Scenario {
  label: string;
  state: unknown;
  promptResult: unknown;
  boomError: string;
  records: string[];
  diagnostics: string[];
  logTypes: string[];
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
  }
}

function errorText(cause: unknown): string {
  if (cause instanceof Error) {
    if (isDynamicRecord(cause) && cause.cause instanceof Error) return cause.cause.message;
    return cause.message;
  }
  return String(cause);
}

async function runScenario(label: string, client: PiRpcTransport, logPath: string): Promise<Scenario> {
  const records: string[] = [];
  const diagnostics: string[] = [];
  client.on("record", (record) => records.push(String(record.type)));
  client.on("diagnostic", (text) => diagnostics.push(text));
  try {
    client.start({ command: FAKE, args: ["--mode", "rpc"], windowsVerbatimArguments: false }, OUT, {
      ...process.env,
      FAKE_PI_LOG: logPath,
    });
    const state = await runCauseEffect(client.request({ type: "get_state" }));
    client.send({ type: "extension_ui_response", id: "ui-1", cancelled: true });
    const promptResult = await runCauseEffect(client.request({ type: "prompt", message: "hola" }, null));
    await waitFor(() => records.includes("agent_end"), `${label} agent_end`);
    let boomError = "";
    try {
      await runCauseEffect(client.request({ type: "boom" }));
    } catch (cause) {
      boomError = errorText(cause);
    }
    assert.equal(boomError, "fake failure");
    const logLines = (await readFile(logPath, "utf8")).trim().split("\n").filter(Boolean);
    const logTypes = logLines.map((line) => {
      const entry = JSON.parse(line);
      return isDynamicRecord(entry) && isDynamicRecord(entry.record) && isString(entry.record.type)
        ? entry.record.type
        : "?";
    });
    return { label, state, promptResult, boomError, records, diagnostics, logTypes };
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
  const ts = await runScenario("ts", new PiRpc((text) => text, "pi"), tsLog);
  const rust = await runScenario("rust", new PiDaemonRpc(binary, (text) => text, "pi"), rustLog);
  const stripLabel = (scenario: Scenario) => ({ ...scenario, label: undefined });
  assert.deepEqual(stripLabel(rust), stripLabel(ts), "Rust Pi daemon scenario differs from the TS PiRpc scenario.");
  const report = { ok: true, binary, ts, rust, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, binary, scenariosEqual: true, records: ts.records })}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
