import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isJSONRPCResultResponse, LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { startStdioMcpRelay } from "../src/backend/mcp-stdio-relay";
import {
  type RelayAction,
  relayCloseNative,
  relayCreateNative,
  relayDisposeNative,
  relayExitDrainNative,
  relayHttpNative,
  relayMessageNative,
  relayResponseCloseNative,
  relayStdioNative,
  relayStopPlanNative,
  relayToolAbortNative,
  relayToolCallNative,
  relayTransportCloseNative,
} from "../src/backend/mcp-stdio-relay-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mcp-stdio-relay-state-e2e");
const results: { readonly name: string; readonly pass: boolean }[] = [];

function check(name: string, run: () => void): void {
  let pass = true;
  try {
    run();
  } catch {
    pass = false;
  }
  results.push({ name, pass });
}

function kinds(actions: readonly RelayAction[]): readonly string[] {
  return actions.map((action) => action.kind);
}

function launchOf(actions: readonly RelayAction[]) {
  for (const action of actions) if (action.kind === "launch") return action;
  return undefined;
}

function writeOf(actions: readonly RelayAction[]) {
  for (const action of actions) if (action.kind === "write") return action;
  return undefined;
}

function sendOf(actions: readonly RelayAction[]) {
  for (const action of actions) if (action.kind === "send") return action;
  return undefined;
}

function ownAnswerOf(actions: readonly RelayAction[]) {
  for (const action of actions) if (action.kind === "ownAnswer") return action;
  return undefined;
}

function armTimerOf(actions: readonly RelayAction[]) {
  for (const action of actions) if (action.kind === "armStartTimer") return action;
  return undefined;
}

function initialize(id: number) {
  return {
    jsonrpc: "2.0" as const,
    id,
    method: "initialize",
    params: {
      protocolVersion: LATEST_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "focused", version: "1" },
    },
  };
}

function initializeResult(id: number) {
  return {
    jsonrpc: "2.0" as const,
    id,
    result: {
      protocolVersion: LATEST_PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: "focused", version: "1" },
    },
  };
}

function directChecks(): void {
  check("http-auth-and-session", () => {
    const instance = relayCreateNative();
    try {
      assert.deepEqual(relayHttpNative(instance, false, null), { kind: "unauthorized" });
      const opened = relayHttpNative(instance, true, null);
      assert.equal(opened.kind, "transport");
      if (opened.kind !== "transport") return;
      assert.equal(opened.isNew, true);
      assert.deepEqual(relayHttpNative(instance, true, "missing"), {
        kind: "notFound",
        body: '{"jsonrpc":"2.0","id":null,"error":{"code":-32001,"message":"Session not found"}}',
      });
      assert.equal(relayTransportCloseNative(instance, opened.transport, null).length, 0);
    } finally {
      relayDisposeNative(instance);
    }
  });

  check("stdio-framing-and-own-answers", () => {
    const instance = relayCreateNative();
    try {
      const opened = relayHttpNative(instance, true, null);
      assert.equal(opened.kind, "transport");
      if (opened.kind !== "transport") return;
      const transport = opened.transport;
      const init = initialize(1);
      const first = relayMessageNative(instance, transport, init);
      assert.deepEqual(kinds(first), ["launch", "write"]);
      const launch = launchOf(first);
      const write = writeOf(first);
      assert.ok(launch && write);
      assert.match(write.frame, /"method":"initialize"/u);
      const entry = launch.entry;
      const response = JSON.stringify(initializeResult(1));
      const split = Math.floor(response.length / 2);
      assert.deepEqual(
        kinds(relayStdioNative(instance, entry, "stopped", Buffer.from(`not-json\n${response.slice(0, split)}`))),
        [],
      );
      const second = relayStdioNative(instance, entry, "stopped", Buffer.from(`${response.slice(split)}\r\n`));
      const sent = sendOf(second);
      assert.ok(sent);
      assert.deepEqual(sent.message, initializeResult(1));
      const notification = relayMessageNative(instance, transport, {
        jsonrpc: "2.0",
        method: "notifications/initialized",
      });
      assert.deepEqual(kinds(notification), ["write"]);
      const call = relayToolCallNative(instance, "openbot-own", "echo", { text: "hi" }, [entry]);
      assert.ok(call);
      assert.match(call.frame, /"method":"tools\/call"/u);
      const answer = relayStdioNative(
        instance,
        entry,
        "stopped",
        Buffer.from(
          `${JSON.stringify({ jsonrpc: "2.0", id: "openbot-own", result: { content: [{ type: "text", text: "hi" }] } })}\n`,
        ),
      );
      const own = ownAnswerOf(answer);
      assert.ok(own);
      assert.equal(own.id, "openbot-own");
      assert.equal(relayToolAbortNative(instance, "openbot-own"), null);
      const callAgain = relayToolCallNative(instance, "openbot-own-2", "echo", { text: "later" }, [entry]);
      assert.ok(callAgain);
      const aborted = relayToolAbortNative(instance, "openbot-own-2");
      assert.ok(aborted);
      assert.match(aborted.frame, /"method":"notifications\/cancelled"/u);
      assert.equal(aborted.entry, entry);
      const late = relayStdioNative(
        instance,
        entry,
        "stopped",
        Buffer.from(`${JSON.stringify({ jsonrpc: "2.0", id: "openbot-own-2", result: { content: [] } })}\n`),
      );
      assert.deepEqual(kinds(late), ["send"]);
      const closed = relayCloseNative(instance);
      assert.deepEqual(closed, [entry]);
    } finally {
      relayDisposeNative(instance);
    }
  });

  check("kept-start-adopt-and-error", () => {
    const instance = relayCreateNative();
    try {
      const opened = relayHttpNative(instance, true, null);
      assert.equal(opened.kind, "transport");
      if (opened.kind !== "transport") return;
      const first = relayMessageNative(instance, opened.transport, initialize(1));
      assert.deepEqual(kinds(first), ["launch", "write"]);
      const launch = launchOf(first);
      assert.ok(launch);
      const entry = launch.entry;
      const closeActions = relayResponseCloseNative(instance, opened.transport, false);
      assert.deepEqual(kinds(closeActions), ["closeTransport"]);
      const kept = relayTransportCloseNative(instance, opened.transport, null);
      assert.deepEqual(kinds(kept), ["armStartTimer"]);
      const timer = armTimerOf(kept);
      assert.equal(timer?.ms, 60_000);
      const secondOpen = relayHttpNative(instance, true, null);
      assert.equal(secondOpen.kind, "transport");
      if (secondOpen.kind !== "transport") return;
      const adopted = relayMessageNative(instance, secondOpen.transport, initialize(2));
      assert.deepEqual(adopted, []);
      const answered = relayStdioNative(instance, entry, "stopped", Buffer.from(`${JSON.stringify(initializeResult(1))}\n`));
      const sent = sendOf(answered);
      assert.ok(sent);
      assert.equal(sent.transport, secondOpen.transport);
      assert.ok(isJSONRPCResultResponse(sent.message));
      assert.equal(sent.message.id, 2);
      const initialized = relayMessageNative(instance, secondOpen.transport, {
        jsonrpc: "2.0",
        method: "notifications/initialized",
      });
      assert.deepEqual(kinds(initialized), ["write"]);
      assert.equal(
        relayToolCallNative(instance, "openbot-check", "echo", {}, [entry])?.frame.includes("tools/call"),
        true,
      );
      const errorInstance = relayCreateNative();
      try {
        const transportOpen = relayHttpNative(errorInstance, true, null);
        assert.equal(transportOpen.kind, "transport");
        if (transportOpen.kind !== "transport") return;
        const started = relayMessageNative(errorInstance, transportOpen.transport, initialize(3));
        const startedEntry = launchOf(started)?.entry;
        assert.ok(startedEntry !== undefined);
        assert.deepEqual(kinds(relayResponseCloseNative(errorInstance, transportOpen.transport, false)), [
          "closeTransport",
        ]);
        assert.deepEqual(kinds(relayTransportCloseNative(errorInstance, transportOpen.transport, null)), [
          "armStartTimer",
        ]);
        const failed = relayStdioNative(
          errorInstance,
          startedEntry,
          "stopped",
          Buffer.from(`${JSON.stringify({ jsonrpc: "2.0", id: 3, error: { code: -32603, message: "no config" } })}\n`),
        );
        assert.deepEqual(kinds(failed), ["abandon"]);
        const retryOpen = relayHttpNative(errorInstance, true, null);
        assert.equal(retryOpen.kind, "transport");
        if (retryOpen.kind !== "transport") return;
        const retried = relayMessageNative(errorInstance, retryOpen.transport, initialize(4));
        assert.deepEqual(kinds(retried), ["stop", "launch", "write"]);
      } finally {
        relayDisposeNative(errorInstance);
      }
    } finally {
      relayDisposeNative(instance);
    }
  });

  check("drain-and-stop-plans", () => {
    assert.deepEqual(relayExitDrainNative(false, false, false), { action: "end", drainMs: 1_000 });
    assert.deepEqual(relayExitDrainNative(true, true, false), { action: "end", drainMs: 1_000 });
    assert.deepEqual(relayExitDrainNative(true, false, false), { action: "drain", drainMs: 1_000 });
    assert.deepEqual(relayStopPlanNative(true, false, true), { action: "skip", graceMs: 2_000 });
    assert.deepEqual(relayStopPlanNative(false, true, false), { action: "win32Kill", graceMs: 2_000 });
    assert.deepEqual(relayStopPlanNative(false, true, true), { action: "win32Tree", graceMs: 2_000 });
    assert.deepEqual(relayStopPlanNative(false, false, true), { action: "posix", graceMs: 2_000 });
  });
}

const SERVER = `
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const dir = process.argv[2];
let buffer = "";
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let end = buffer.indexOf("\\n"); end >= 0; end = buffer.indexOf("\\n")) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    const message = JSON.parse(line);
    if (message.method === "initialize") {
      const answer = JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "focused", version: "1" } } }) + "\\r\\n";
      process.stdout.write(answer.slice(0, 9));
      setTimeout(() => process.stdout.write(answer.slice(9)), 10);
    } else if (message.method === "tools/list") {
      process.stdout.write("garbage line\\n");
      send({ jsonrpc: "2.0", id: message.id, result: { tools: [{ name: "echo", inputSchema: { type: "object" } }] } });
    } else if (message.method === "tools/call") {
      if (message.params.arguments && message.params.arguments.slow) continue;
      send({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: String((message.params.arguments && message.params.arguments.text) || "ok") }] } });
    } else if (message.method === "notifications/cancelled") {
      writeFileSync(join(dir, "cancelled-" + message.params.requestId), "");
    }
  }
});
`;

async function waitFor(check: () => boolean | Promise<boolean>, label: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

async function realRelayCheck(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "openbot-mcp-stdio-relay-state-"));
  try {
    const program = join(root, "server.cjs");
    await writeFile(program, SERVER);
    const relay = await runCauseEffect(
      startStdioMcpRelay({
        command: process.execPath,
        args: [program, root],
        env: Object.fromEntries(
          Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
        ),
        cwd: root,
      }),
    );
    const headers = {
      authorization: `Bearer ${relay.token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    const unauthorized = await fetch(relay.url, {
      method: "POST",
      headers: { ...headers, authorization: "Bearer wrong" },
      body: JSON.stringify(initialize(1)),
    });
    assert.equal(unauthorized.status, 401);
    const missing = await fetch(relay.url, {
      method: "POST",
      headers: { ...headers, "mcp-session-id": "missing" },
      body: JSON.stringify(initialize(1)),
    });
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32001, message: "Session not found" },
    });
    const init = await fetch(relay.url, {
      method: "POST",
      headers,
      body: JSON.stringify(initialize(1)),
    });
    const sessionId = init.headers.get("mcp-session-id") ?? "";
    assert.match(await init.text(), /"serverInfo"/u);
    const sessionHeaders = { ...headers, "mcp-session-id": sessionId };
    const initialized = await fetch(relay.url, {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    assert.ok(initialized.ok);
    const listed = await fetch(relay.url, {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    assert.match(await listed.text(), /"echo"/u);
    await waitFor(async () => (await runCauseEffect(relay.callTool("echo", {}))) !== null, "ready tool target");
    const result = await runCauseEffect(relay.callTool("echo", { text: "focused" }));
    assert.deepEqual(result, { result: { content: [{ type: "text", text: "focused" }] } });
    const timedOut = await runCauseEffect(
      relay
        .callTool("echo", { slow: true })
        .pipe(Effect.timeoutOrElse({ duration: 100, orElse: () => Effect.succeed(null) })),
    );
    assert.equal(timedOut, null);
    await waitFor(async () => {
      const entries = await readdir(root);
      return entries.some((name) => name.startsWith("cancelled-openbot-"));
    }, "the cancelled tool call");
    await runCauseEffect(relay.close());
    results.push({ name: "real-relay-http-and-tools", pass: true });
  } catch {
    results.push({ name: "real-relay-http-and-tools", pass: false });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  directChecks();
  await realRelayCheck();
  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
