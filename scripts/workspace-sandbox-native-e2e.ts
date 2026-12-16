import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AgentSummary } from "@openbot/contracts/ipc";
import {
  agentWriteAreas,
  codexSandboxMode,
  workspaceExcludedFolders,
  workspaceTemporaryPaths,
} from "../src/backend/agent/workspace-sandbox";

const codexApprovalPolicy = (agent: Pick<AgentSummary, "access">, asksFirst: boolean) => {
  const native = workspaceSandboxOps.approvalPolicyNative(agent.access ?? null, asksFirst);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};

import { operations as workspaceSandboxOps } from "../src/backend/agent/workspace-sandbox-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/workspace-sandbox-native-e2e");

function libraryFile():
  | "openbot_workspace_sandbox.dll"
  | "libopenbot_workspace_sandbox.dylib"
  | "libopenbot_workspace_sandbox.so" {
  if (process.platform === "win32") return "openbot_workspace_sandbox.dll";
  if (process.platform === "darwin") return "libopenbot_workspace_sandbox.dylib";
  return "libopenbot_workspace_sandbox.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Outcome = { readonly value: unknown } | { readonly error: string };

function outcome(run: () => unknown): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

type SandboxAgent = Pick<AgentSummary, "id" | "access" | "additionalFolders" | "provider" | "workspacePath">;

function sandboxAgent(overrides: Partial<SandboxAgent>): SandboxAgent {
  return {
    id: "agent-1",
    access: "workspace",
    provider: "codex",
    workspacePath: "/work/agent-1",
    ...overrides,
  };
}

const CASES: readonly DecodeCase[] = [
  { name: "sandbox-mode-workspace", run: () => outcome(() => codexSandboxMode(sandboxAgent({}))) },
  {
    name: "sandbox-mode-full-access",
    run: () => outcome(() => codexSandboxMode(sandboxAgent({ access: "full" }))),
  },
  { name: "approval-asks-first", run: () => outcome(() => codexApprovalPolicy({ access: "full" }, true)) },
  { name: "approval-enforced", run: () => outcome(() => codexApprovalPolicy({ access: "workspace" }, true)) },
  { name: "approval-no-ask", run: () => outcome(() => codexApprovalPolicy({ access: "full" }, false)) },
  {
    name: "excluded-enforced",
    run: () => outcome(() => workspaceExcludedFolders({ access: "workspace", excludedFolders: ["/x/y"] })),
  },
  {
    name: "excluded-not-enforced",
    run: () => outcome(() => workspaceExcludedFolders({ access: "full", excludedFolders: ["/x/y"] })),
  },
  { name: "temp-paths-current", run: () => outcome(() => workspaceTemporaryPaths()) },
  { name: "temp-paths-win32", run: () => outcome(() => workspaceTemporaryPaths("win32")) },
  { name: "temp-paths-linux", run: () => outcome(() => workspaceTemporaryPaths("linux")) },
  {
    name: "write-areas",
    run: () =>
      outcome(() =>
        agentWriteAreas(
          [
            sandboxAgent({ id: "a1", workspacePath: "/work/a1", additionalFolders: ["/extra1"] }),
            sandboxAgent({ id: "a2", access: "full", workspacePath: "/work/a2" }),
          ],
          "/shared",
        ),
      ),
  },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_WORKSPACE_SANDBOX_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_WORKSPACE_SANDBOX_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_WORKSPACE_SANDBOX_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_WORKSPACE_SANDBOX_DISABLED;
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

function directChecks(): void {
  let pass = true;
  try {
    assert.deepStrictEqual(workspaceSandboxOps.effectiveFoldersNative(["/a", "/b"], ["/b", "/c"]), ["/a", "/b", "/c"]);
    assert.deepStrictEqual(workspaceSandboxOps.existingFoldersNative(["/a", "/b", "/c"], [true, false, true]), [
      "/a",
      "/c",
    ]);
    assert.deepStrictEqual(workspaceSandboxOps.unwritableFoldersNative(["/a", "/b"], ["/b"]), ["/b"]);
    assert.deepStrictEqual(workspaceSandboxOps.writableRootsNative("/ws", "/shared", ["/extra"]), [
      "/ws",
      "/shared",
      "/extra",
    ]);
    assert.deepStrictEqual(workspaceSandboxOps.pathNamesNative("/a/b/../c", false), ["a", "b", "..", "c"]);
    assert.deepStrictEqual(workspaceSandboxOps.pathNamesNative("C:\\a\\b", true), ["C:", "a", "b"]);
    assert.deepStrictEqual(workspaceSandboxOps.temporaryPathsNative("linux", "/tmp"), ["/tmp"]);
    assert.deepStrictEqual(workspaceSandboxOps.temporaryPathsNative("darwin", "/var/folders/x"), [
      "/tmp",
      "/var/folders/x",
    ]);
    assert.strictEqual(
      workspaceSandboxOps.confinedWritesNative("workspace", [{ absolute: true, inRoots: true, inExcluded: false }]),
      true,
    );
    assert.strictEqual(
      workspaceSandboxOps.confinedWritesNative("workspace", [{ absolute: true, inRoots: true, inExcluded: true }]),
      false,
    );
    assert.strictEqual(workspaceSandboxOps.confinedWritesNative("full", []), false);
  } catch {
    pass = false;
  }
  process.env.OPENBOT_WORKSPACE_SANDBOX_DISABLED = "1";
  const disabledUndefined =
    workspaceSandboxOps.effectiveFoldersNative([], []) === undefined &&
    workspaceSandboxOps.pathNamesNative("/a", false) === undefined &&
    workspaceSandboxOps.confinedWritesNative("workspace", []) === undefined;
  delete process.env.OPENBOT_WORKSPACE_SANDBOX_DISABLED;
  results.push({ name: "direct-checks", pass: pass && disabledUndefined });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_WORKSPACE_SANDBOX_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `workspace sandbox library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);
  directChecks();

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
