import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";
import { resolveClaudeDaemonBinary, spawnClaudeThroughDaemon } from "../src/backend/claude-daemon-client";
import { isRecord } from "../src/backend/protocol";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-daemon-parity-e2e");
const FAKE = join(OUT, "fake-claude.mjs");
const DEADLINE_MS = 20_000;
const inputLines = ["hello", ...Array.from({ length: 96 }, (_, index) => `line-${index}`), "exit-now"];

const FAKE_SOURCE = [
  "#!/usr/bin/env node",
  "import { appendFileSync } from 'node:fs';",
  "import { createInterface } from 'node:readline';",
  "const LOG = process.env.FAKE_CLAUDE_LOG;",
  "const log = (entry) => { if (LOG) appendFileSync(LOG, JSON.stringify(entry) + '\\n'); };",
  "process.stderr.write('fake claude diag\\npartial stderr tail');",
  "const lines = createInterface({ input: process.stdin });",
  "lines.on('line', (line) => {",
  "  log({ line });",
  "  if (line.includes('exit-now')) {",
  "    process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init' }) + '\\n');",
  "    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: 'done' }) + '\\n');",
  "    setTimeout(() => process.exit(0), 20);",
  "  }",
  "});",
  "",
].join("\n");

interface SpawnOptionsLike {
  command: string;
  args: string[];
  cwd?: string;
  env: Record<string, string | undefined>;
  signal: AbortSignal;
}

type SpawnFn = (options: SpawnOptionsLike, onStderr: (chunk: Buffer) => void) => SpawnedProcess;

interface Scenario {
  label: string;
  stdout: string;
  stderrTail: string;
  exitA: { code: number | null; signal: string | null };
  killAfterExit: boolean;
  exitCodeA: number | null;
  killHang: boolean;
  exitB: { code: number | null; signal: string | null };
  signalCodeB: string | null;
  missingError: boolean;
  missingExit: boolean;
  logLines: string[];
}

function spawnGroup(options: SpawnOptionsLike, onStderr: (chunk: Buffer) => void): SpawnedProcess {
  const child = spawn(options.command, options.args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  });
  child.stderr.on("data", onStderr);
  child.stderr.on("error", () => {});
  const abort = () => child.kill();
  const release = () => options.signal.removeEventListener("abort", abort);
  options.signal.addEventListener("abort", abort, { once: true });
  child.once("exit", release);
  child.once("error", release);
  if (options.signal.aborted) abort();
  return child;
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
  }
}

interface CollectedExit {
  code: number | null;
  signal: string | null;
}

function collect(proc: SpawnedProcess) {
  const state: { stdout: string; exit: CollectedExit | null; error: boolean } = {
    stdout: "",
    exit: null,
    error: false,
  };
  proc.stdout.on("data", (chunk: Buffer) => {
    state.stdout += chunk.toString("utf8");
  });
  proc.on("exit", (code, signal) => {
    state.exit = { code, signal };
  });
  proc.on("error", () => {
    state.error = true;
  });
  return state;
}

async function runScenario(label: string, spawnFn: SpawnFn, logPath: string): Promise<Scenario> {
  const env = { ...process.env, FAKE_CLAUDE_LOG: logPath };
  const controllerA = new AbortController();
  let stderrA = "";
  const procA = spawnFn({ command: FAKE, args: ["--print"], cwd: OUT, env, signal: controllerA.signal }, (chunk) => {
    stderrA += chunk.toString("utf8");
  });
  const stateA = collect(procA);
  for (const line of inputLines) procA.stdin.write(`${line}\n`);
  procA.stdin.end();
  await waitFor(() => stateA.exit !== null, `${label} first exit`);
  const killAfterExit = procA.kill("SIGTERM");
  const controllerB = new AbortController();
  const procB = spawnFn({ command: FAKE, args: ["--print"], cwd: OUT, env, signal: controllerB.signal }, () => {});
  const stateB = collect(procB);
  procB.stdin.write("hang\n");
  {
    const deadline = Date.now() + DEADLINE_MS;
    let logged = false;
    while (!logged && Date.now() < deadline) {
      try {
        const content = await readFile(logPath, "utf8");
        logged = content.includes('"hang"');
      } catch {}
      if (!logged) await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
    }
    assert.ok(logged, `${label} hang prompt logged`);
  }
  const killHang = procB.kill("SIGTERM");
  await waitFor(() => stateB.exit !== null, `${label} killed exit`);
  const controllerC = new AbortController();
  const procC = spawnFn(
    { command: join(OUT, "no-such-binary-xyz"), args: [], cwd: OUT, env, signal: controllerC.signal },
    () => {},
  );
  const stateC = collect(procC);
  await waitFor(() => stateC.error, `${label} missing error`);
  await new Promise((resolveSleep) => setTimeout(resolveSleep, 300));
  const logLines = (await readFile(logPath, "utf8")).trim().split("\n").filter(Boolean);
  const inputs = logLines.map((line) => {
    const parsed = JSON.parse(line);
    const entry = isRecord(parsed) ? parsed : {};
    return typeof entry.line === "string" ? entry.line : "?";
  });
  return {
    label,
    stdout: stateA.stdout,
    stderrTail: stderrA,
    exitA: stateA.exit ?? { code: null, signal: null },
    killAfterExit,
    exitCodeA: procA.exitCode,
    killHang,
    exitB: stateB.exit ?? { code: null, signal: null },
    signalCodeB: procB.signalCode ?? null,
    missingError: stateC.error,
    missingExit: stateC.exit !== null,
    logLines: inputs,
  };
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  if (process.platform === "win32") {
    const report = { ok: true, skipped: "win32 fake executable needs a shell wrapper" };
    await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return;
  }
  const binary = resolveClaudeDaemonBinary();
  assert.ok(binary, "openbot-claude binary not found; run cargo build --release --manifest-path native/Cargo.toml");
  await writeFile(FAKE, FAKE_SOURCE);
  await chmod(FAKE, 0o755);
  const tsLog = join(OUT, "ts-log.jsonl");
  const rustLog = join(OUT, "rust-log.jsonl");
  await writeFile(tsLog, "");
  await writeFile(rustLog, "");
  const ts = await runScenario("ts", spawnGroup, tsLog);
  const rust = await runScenario(
    "rust",
    (options, onStderr) => spawnClaudeThroughDaemon(binary, options, { push: onStderr }),
    rustLog,
  );
  const stripLabel = (scenario: Scenario) => ({ ...scenario, label: undefined });
  assert.deepEqual(rust.logLines, [...inputLines, "hang"]);
  assert.deepEqual(
    stripLabel(rust),
    stripLabel(ts),
    "Rust Claude spawner scenario differs from the TS group spawner scenario.",
  );
  const report = { ok: true, binary, ts, rust, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, binary, scenariosEqual: true, stdout: ts.stdout })}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
