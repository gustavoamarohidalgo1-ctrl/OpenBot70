import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isString } from "@openbot/contracts/runtime-values";
import { AcpAgentClient } from "../src/backend/acp-client";
import { AcpDaemonStateClient, resolveAcpDaemonBinary } from "../src/backend/acp-daemon-client";
import { OPENCODE_ACP_FLAVOR } from "../src/backend/acp-flavor-opencode";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { decodeRecordResponse, getArray, getRecord, getString, isRecord } from "../src/backend/protocol";

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-state-real-turn-e2e");
const WORKSPACE = join(OUT, "workspace");
const DEADLINE_MS = 180_000;

interface Scenario {
  label: string;
  modelsCount: number;
  settingsOptionsCount: number;
  completedStatus: string;
  replyContainsHcola: boolean;
  hasUsage: boolean;
  notifications: string[];
}

function resolveOpencodeBinary(): string | null {
  const candidates = [
    process.env.OPENCODE_BIN,
    "/opt/homebrew/bin/opencode",
    join(homedir(), ".opencode/bin/opencode"),
    "/usr/local/bin/opencode",
  ].filter((candidate): candidate is string => Boolean(candidate));
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

async function runScenario(label: string, client: AgentClient): Promise<Scenario> {
  const replyTexts: string[] = [];
  const notifications: string[] = [];
  let completedStatus = "";
  let hasUsage = false;
  client.on("notification", (notification) => {
    notifications.push(notification.method);
    const params = notification.params;
    if (!isRecord(params)) return;
    if (notification.method === "openbot/usage") hasUsage = true;
    if (notification.method === "item/completed") {
      const item = params.item;
      if (isRecord(item) && item.type === "agentMessage") {
        const text = getString(item, "text");
        if (text) replyTexts.push(text);
        else if (Array.isArray(item.content)) {
          for (const part of item.content) {
            if (isRecord(part) && isString(part.text)) replyTexts.push(part.text);
          }
        }
      }
    }
    if (notification.method === "turn/completed") {
      completedStatus = getString(getRecord(params, "turn"), "status") ?? "";
    }
  });
  client.on("request", (request) => {
    client.respond(request.id, { decision: "accept", outcome: { outcome: "selected", optionId: "allow_once" } });
  });
  try {
    client.start();
    const request = (method: string, params: unknown) =>
      runCauseEffect(client.request(method, params, decodeRecordResponse));
    await request("initialize", {});
    const models = await request("model/list", {});
    const data = getArray(models, "data");
    const first = isRecord(data[0]) ? data[0] : {};
    const model = getString(first, "model") ?? "default";
    const started = await request("thread/start", { cwd: WORKSPACE, model, dynamicTools: [] });
    const threadId = getString(getRecord(started, "thread"), "id") ?? "";
    assert.ok(threadId, `${label} thread id`);
    let settingsOptionsCount = -1;
    if (client.readSessionSettings) {
      const snapshot = await runCauseEffect(client.readSessionSettings(threadId));
      settingsOptionsCount = snapshot.options.length;
    }
    await request("turn/start", {
      threadId,
      clientTurnId: "real-1",
      input: [{ type: "text", text: "Reply with exactly this word: hola" }],
    });
    const deadline = Date.now() + DEADLINE_MS;
    while (!completedStatus && Date.now() < deadline) {
      await new Promise((resolveSleep) => setTimeout(resolveSleep, 200));
    }
    return {
      label,
      modelsCount: data.length,
      settingsOptionsCount,
      completedStatus,
      replyContainsHcola: replyTexts.join(" ").includes("hola"),
      hasUsage,
      notifications,
    };
  } finally {
    await runCauseEffect(client.stop()).catch(() => undefined);
  }
}

async function main(): Promise<void> {
  await mkdir(WORKSPACE, { recursive: true });
  const opencode = resolveOpencodeBinary();
  if (!opencode) {
    const report = { ok: true, skipped: "opencode binary not found" };
    await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return;
  }
  const binary = resolveAcpDaemonBinary();
  assert.ok(binary, "openbot-acp binary not found; run cargo build --release --manifest-path native/Cargo.toml");
  const cli = { executable: opencode, version: "", source: "system" as const };
  const options = {
    provider: "opencode" as const,
    flavor: OPENCODE_ACP_FLAVOR,
    argv: ["acp"],
    env: {},
    label: "OpenCode",
    signInMessage: "Sign in to OpenCode.",
  };
  const ts = await runScenario("ts", new AcpAgentClient(cli, 120_000, options));
  const rust = await runScenario("rust", new AcpDaemonStateClient(binary, cli, 120_000, options));
  const common = (scenario: Scenario) => ({
    modelsCount: scenario.modelsCount,
    settingsOptionsCount: scenario.settingsOptionsCount,
    completedStatus: scenario.completedStatus,
    replyContainsHcola: scenario.replyContainsHcola,
    hasUsage: scenario.hasUsage,
  });
  assert.deepEqual(common(rust), common(ts), "Rust ACP real turn differs from the TS client turn.");
  assert.equal(ts.completedStatus, "completed");
  assert.ok(ts.replyContainsHcola);
  const report = { ok: true, binary, opencode, ts, rust, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, scenariosEqual: true, ts: common(ts), rust: common(rust) })}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
