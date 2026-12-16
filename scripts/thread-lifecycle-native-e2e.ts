import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  approvalRevokedNative,
  approvalsValidNative,
  featuresConfigNative,
  missingSessionFileNative,
  waitingForMcpStartupNative,
} from "../src/backend/agent/thread-lifecycle-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/thread-lifecycle-native-e2e");

function libraryFile():
  | "openbot_thread_lifecycle.dll"
  | "libopenbot_thread_lifecycle.dylib"
  | "libopenbot_thread_lifecycle.so" {
  if (process.platform === "win32") return "openbot_thread_lifecycle.dll";
  if (process.platform === "darwin") return "libopenbot_thread_lifecycle.dylib";
  return "libopenbot_thread_lifecycle.so";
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

const BASE = {
  "features.goals": false,
  "features.request_permissions_tool": false,
  "features.multi_agent_v2_dynamic_tools": true,
  "features.mcp_tool_list_changed": true,
};

function directChecks(): void {
  check("features-config", () => {
    assert.deepStrictEqual(
      featuresConfigNative({ base: BASE, versionUnknown: true, takes164: false, takes162: false }),
      BASE,
    );
    assert.deepStrictEqual(
      featuresConfigNative({ base: BASE, versionUnknown: false, takes164: false, takes162: true }),
      {
        "features.goals": false,
        "features.request_permissions_tool": false,
        "features.multi_agent_v2_dynamic_tools": true,
      },
    );
    assert.deepStrictEqual(
      featuresConfigNative({ base: BASE, versionUnknown: false, takes164: false, takes162: false }),
      { "features.goals": false, "features.request_permissions_tool": false },
    );
  });
  check("waiting-for-mcp-startup", () => {
    assert.deepStrictEqual(waitingForMcpStartupNative({ config: { model: "x" } }, 0), {
      config: { model: "x", mcp_optional_startup_grace_ms: 0 },
    });
    assert.deepStrictEqual(waitingForMcpStartupNative({ other: 1 }, 0), { other: 1 });
  });
  check("approvals", () => {
    assert.strictEqual(approvalsValidNative([["ns", { tool: { approval_mode: "approve" } }]]), true);
    assert.strictEqual(approvalsValidNative([["ns", "nope"]]), false);
    assert.strictEqual(approvalsValidNative([[42, {}]]), false);
    assert.strictEqual(
      approvalRevokedNative([
        { kind: "changed", beforePresent: true, afterPresent: true, beforeJson: '"a"', afterJson: '"a"' },
      ]),
      false,
    );
    assert.strictEqual(
      approvalRevokedNative([
        { kind: "changed", beforePresent: true, afterPresent: true, beforeJson: '"a"', afterJson: '"b"' },
      ]),
      true,
    );
    assert.strictEqual(approvalRevokedNative([{ kind: "added", isNew: true, isApprove: true }]), false);
    assert.strictEqual(approvalRevokedNative([{ kind: "added", isNew: true, isApprove: false }]), true);
    assert.strictEqual(approvalRevokedNative([{ kind: "added", isNew: false, isApprove: false }]), false);
  });
  check("missing-session-file", () => {
    assert.strictEqual(missingSessionFileNative(true, "ENOENT"), true);
    assert.strictEqual(missingSessionFileNative(true, "EACCES"), false);
    assert.strictEqual(missingSessionFileNative(false, "ENOENT"), false);
    assert.strictEqual(missingSessionFileNative(true, null), false);
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_THREAD_LIFECYCLE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `thread lifecycle library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_THREAD_LIFECYCLE_DISABLED = "1";
  const disabledUndefined =
    featuresConfigNative({ base: BASE, versionUnknown: true, takes164: true, takes162: true }) === undefined &&
    waitingForMcpStartupNative({}, 0) === undefined &&
    approvalsValidNative([]) === undefined &&
    approvalRevokedNative([]) === undefined &&
    missingSessionFileNative(true, "ENOENT") === undefined;
  delete process.env.OPENBOT_THREAD_LIFECYCLE_DISABLED;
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
