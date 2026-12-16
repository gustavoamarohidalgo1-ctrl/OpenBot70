import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AgentModelOption } from "@openbot/contracts/ipc";
import {
  operations as customEndpointsOps,
  effortInModelIdNative,
  effortVariantNative,
  savesModelNative,
} from "../src/backend/agent/custom-endpoints-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/custom-endpoints-native-e2e");

function libraryFile():
  | "openbot_custom_endpoints.dll"
  | "libopenbot_custom_endpoints.dylib"
  | "libopenbot_custom_endpoints.so" {
  if (process.platform === "win32") return "openbot_custom_endpoints.dll";
  if (process.platform === "darwin") return "libopenbot_custom_endpoints.dylib";
  return "libopenbot_custom_endpoints.so";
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

function modelOption(overrides: Partial<AgentModelOption>): AgentModelOption {
  return {
    provider: "codex",
    id: "gpt-5",
    name: "GPT-5",
    description: "",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
    ...overrides,
  };
}

function directChecks(): void {
  check("saves-model", () => {
    assert.strictEqual(savesModelNative(["ep/model-a"], "ep/model-a"), true);
    assert.strictEqual(savesModelNative(["ep/model-a"], "ep/model-a/high"), true);
    assert.strictEqual(savesModelNative(["ep/model-a"], "ep/model-b-high"), false);
    assert.strictEqual(savesModelNative(["ep/model-a"], "ep/model-a-weird"), false);
    assert.strictEqual(savesModelNative(["model-a"], "model-a"), true);
    assert.strictEqual(savesModelNative([], "/model-a"), false);
    assert.strictEqual(savesModelNative(["ep/model-a"], "other/model-a-high"), false);
  });
  check("endpoint-of-model", () => {
    assert.strictEqual(customEndpointsOps.endpointOfModelNative("ep/model"), "ep");
    assert.strictEqual(customEndpointsOps.endpointOfModelNative("/model"), null);
    assert.strictEqual(customEndpointsOps.endpointOfModelNative("noslash"), null);
    assert.strictEqual(customEndpointsOps.endpointOfModelNative("a/b/c"), "a");
    assert.strictEqual(customEndpointsOps.endpointOfModelNative(""), null);
  });
  check("default-model", () => {
    assert.strictEqual(customEndpointsOps.isCustomAgentDefaultModelNative("ep/default", "default"), true);
    assert.strictEqual(customEndpointsOps.isCustomAgentDefaultModelNative("default", "default"), true);
    assert.strictEqual(customEndpointsOps.isCustomAgentDefaultModelNative("ep/other", "default"), false);
    assert.strictEqual(customEndpointsOps.isCustomAgentDefaultModelNative("ep/default-x", "default"), false);
  });
  check("same-custom-agent", () => {
    assert.strictEqual(customEndpointsOps.sameCustomAgentNative("agent-x", "agent-x"), true);
    assert.strictEqual(customEndpointsOps.sameCustomAgentNative("agent-x", "agent-y"), false);
    assert.strictEqual(customEndpointsOps.sameCustomAgentNative(null, null), false);
    assert.strictEqual(customEndpointsOps.sameCustomAgentNative("agent-x", null), false);
  });
  check("effort-variant", () => {
    const models = [
      modelOption({ id: "gpt-5", supportedReasoningEfforts: ["low", "high"] }),
      modelOption({ id: "gpt-5-mini", reasoningEffortConfigurable: false, supportedReasoningEfforts: ["low"] }),
      modelOption({ id: "claude", provider: "claude", supportedReasoningEfforts: ["medium"] }),
    ];
    assert.deepStrictEqual(effortVariantNative(models, "gpt-5-high"), { model: models[0], effort: "high" });
    assert.strictEqual(effortVariantNative(models, "gpt-5-xhigh"), null);
    assert.strictEqual(effortVariantNative(models, "gpt-5-mini-low"), null);
    assert.deepStrictEqual(effortVariantNative(models, "claude-medium"), { model: models[2], effort: "medium" });
    assert.strictEqual(effortVariantNative(models, "unknown-low"), null);
  });
  check("effort-in-model-id", () => {
    assert.strictEqual(effortInModelIdNative("gpt-5-high"), "high");
    assert.strictEqual(effortInModelIdNative("model_XHIGH"), "xhigh");
    assert.strictEqual(effortInModelIdNative("model-ultra"), "ultra");
    assert.strictEqual(effortInModelIdNative("plain-model"), null);
    assert.strictEqual(effortInModelIdNative("high-model"), "high");
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_CUSTOM_ENDPOINTS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `custom endpoints library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_CUSTOM_ENDPOINTS_DISABLED = "1";
  const disabledUndefined =
    savesModelNative([], "x") === undefined &&
    customEndpointsOps.endpointOfModelNative("a/b") === undefined &&
    effortInModelIdNative("m-high") === undefined &&
    effortVariantNative([], "m") === undefined;
  delete process.env.OPENBOT_CUSTOM_ENDPOINTS_DISABLED;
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
