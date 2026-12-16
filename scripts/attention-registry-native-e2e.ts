import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { operations as attentionRegistryOps, toolAnswerNative } from "../src/backend/agent/attention-registry-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/attention-registry-native-e2e");

function libraryFile():
  | "openbot_attention_registry.dll"
  | "libopenbot_attention_registry.dylib"
  | "libopenbot_attention_registry.so" {
  if (process.platform === "win32") return "openbot_attention_registry.dll";
  if (process.platform === "darwin") return "libopenbot_attention_registry.dylib";
  return "libopenbot_attention_registry.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function check(name: string, run: () => void): void {
  let pass = true;
  try {
    run();
  } catch {
    pass = false;
  }
  results.push({ name, pass });
}

function directChecks(): void {
  check("pending-decisions", () => {
    assert.strictEqual(
      attentionRegistryOps.closesForUserMessageNative({
        pendingAgentId: "a1",
        agentId: "a1",
        pendingThreadId: "t1",
        publicThreadId: "t1",
        pendingTurnId: "u1",
        turnId: "u1",
        saving: false,
        detached: false,
        responseKind: "dynamic-tool",
      }),
      true,
    );
    assert.strictEqual(
      attentionRegistryOps.closesForUserMessageNative({
        pendingAgentId: "a1",
        agentId: "a1",
        pendingThreadId: "t1",
        publicThreadId: "t1",
        pendingTurnId: "u1",
        turnId: "u1",
        saving: false,
        detached: false,
        responseKind: "mcp-elicitation",
      }),
      false,
    );
    assert.strictEqual(attentionRegistryOps.outlivesTurnNative({ detachedPresent: false, subagent: true }), true);
    assert.strictEqual(
      attentionRegistryOps.plainBlockNative({
        vault: false,
        apiKey: false,
        location: false,
        autoPresent: false,
        anySecret: true,
      }),
      false,
    );
    assert.strictEqual(
      attentionRegistryOps.providerStopsCallNative({ detachPresent: false, answerBeforePresent: true }),
      true,
    );
  });
  check("answers-and-credits", () => {
    assert.strictEqual(attentionRegistryOps.answerViaNative(true), "remote");
    assert.strictEqual(attentionRegistryOps.answerViaNative(false), "local");
    assert.strictEqual(
      attentionRegistryOps.respondsAsAdminNative({ hasResponder: false, canAdminister: null, owner: false }),
      true,
    );
    assert.strictEqual(
      attentionRegistryOps.respondsAsAdminNative({ hasResponder: true, canAdminister: false, owner: true }),
      false,
    );
    assert.strictEqual(attentionRegistryOps.creditsSumNative([0.1, 0.2]), 0.3);
    assert.strictEqual(attentionRegistryOps.creditsSumNative([1.2345]), 1.235);
  });
  check("tool-answer-and-host", () => {
    assert.deepStrictEqual(
      toolAnswerNative({ decision: "accept", hasResponder: true, phone: null, hasChoice: false, choice: null }),
      { decision: "accept", via: "remote" },
    );
    assert.strictEqual(attentionRegistryOps.httpsHostOkNative("https:", "Example.COM"), "example.com");
    assert.strictEqual(attentionRegistryOps.httpsHostOkNative("http:", "example.com"), null);
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_ATTENTION_REGISTRY_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `attention registry library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_ATTENTION_REGISTRY_DISABLED = "1";
  const disabledUndefined =
    attentionRegistryOps.answerViaNative(true) === undefined &&
    attentionRegistryOps.closesForUserMessageNative({
      pendingAgentId: "a",
      agentId: "a",
      pendingThreadId: "t",
      publicThreadId: "t",
      pendingTurnId: "u",
      turnId: "u",
      saving: false,
      detached: false,
      responseKind: "dynamic-tool",
    }) === undefined &&
    attentionRegistryOps.outlivesTurnNative({ detachedPresent: false, subagent: false }) === undefined &&
    attentionRegistryOps.plainBlockNative({
      vault: false,
      apiKey: false,
      location: false,
      autoPresent: false,
      anySecret: false,
    }) === undefined &&
    attentionRegistryOps.providerStopsCallNative({ detachPresent: false, answerBeforePresent: false }) === undefined &&
    attentionRegistryOps.respondsAsAdminNative({ hasResponder: true, canAdminister: null, owner: true }) ===
      undefined &&
    attentionRegistryOps.creditsSumNative([]) === undefined &&
    toolAnswerNative({ decision: "accept", hasResponder: false, phone: null, hasChoice: false, choice: null }) ===
      undefined &&
    attentionRegistryOps.httpsHostOkNative("https:", "example.com") === undefined;
  delete process.env.OPENBOT_ATTENTION_REGISTRY_DISABLED;
  results.push({ name: "direct-disabled-undefined", pass: disabledUndefined });

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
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
