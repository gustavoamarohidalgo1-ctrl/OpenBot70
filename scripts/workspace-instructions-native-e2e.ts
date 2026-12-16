import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  daemonFailureNative,
  daemonFileNameNative,
  missingFilterNative,
  promptTrimNative,
} from "../src/backend/agent/workspace-instructions-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/workspace-instructions-native-e2e");

function libraryFile():
  | "openbot_workspace_instructions.dll"
  | "libopenbot_workspace_instructions.dylib"
  | "libopenbot_workspace_instructions.so" {
  if (process.platform === "win32") return "openbot_workspace_instructions.dll";
  if (process.platform === "darwin") return "libopenbot_workspace_instructions.dylib";
  return "libopenbot_workspace_instructions.so";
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
  check("daemon-file-name", () => {
    const names = ["AGENTS.md", "CLAUDE.md"] as const;
    assert.strictEqual(daemonFileNameNative("CLAUDE.md", names), "CLAUDE.md");
    assert.strictEqual(daemonFileNameNative("NOPE.md", names), "AGENTS.md");
    assert.strictEqual(daemonFileNameNative(42, names), "AGENTS.md");
    assert.strictEqual(daemonFileNameNative(undefined, names), "AGENTS.md");
  });
  check("prompt-trim", () => {
    assert.deepStrictEqual(promptTrimNative("  hello world  ", 100, 13, 1000), {
      text: "hello world",
      truncated: false,
    });
    assert.deepStrictEqual(promptTrimNative("abcdef", 3, 6, 1000), { text: "abc", truncated: true });
    assert.deepStrictEqual(promptTrimNative("abc", 3, 5000, 1000), { text: "abc", truncated: true });
    assert.deepStrictEqual(promptTrimNative("ab😀cd", 3, 4, 1000), undefined);
  });
  check("missing-filter", () => {
    assert.deepStrictEqual(missingFilterNative(["A", "B", "C"], ["C", "A"]), ["A", "C"]);
    assert.deepStrictEqual(missingFilterNative(["A"], []), []);
  });
  check("daemon-failure", () => {
    assert.deepStrictEqual(
      daemonFailureNative({
        isRefused: true,
        isFailed: false,
        reason: "outside",
        operation: null,
        message: null,
        method: "read",
      }),
      { tag: "refused", reason: "outside" },
    );
    assert.deepStrictEqual(
      daemonFailureNative({
        isRefused: true,
        isFailed: false,
        reason: "bogus",
        operation: null,
        message: null,
        method: "read",
      }),
      { tag: "refused", reason: "changed" },
    );
    assert.deepStrictEqual(
      daemonFailureNative({
        isRefused: false,
        isFailed: true,
        reason: null,
        operation: "write",
        message: "disk full",
        method: "save",
      }),
      { tag: "failed", operation: "write", message: "disk full" },
    );
    assert.deepStrictEqual(
      daemonFailureNative({
        isRefused: false,
        isFailed: false,
        reason: null,
        operation: null,
        message: null,
        method: "save",
      }),
      { tag: "other", operation: "write" },
    );
    assert.deepStrictEqual(
      daemonFailureNative({
        isRefused: false,
        isFailed: false,
        reason: null,
        operation: null,
        message: null,
        method: "read",
      }),
      { tag: "other", operation: "read" },
    );
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_WORKSPACE_INSTRUCTIONS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `workspace instructions library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_WORKSPACE_INSTRUCTIONS_DISABLED = "1";
  const disabledUndefined =
    daemonFileNameNative("AGENTS.md", ["AGENTS.md"]) === undefined &&
    promptTrimNative("x", 10, 1, 100) === undefined &&
    missingFilterNative(["A"], ["A"]) === undefined &&
    daemonFailureNative({
      isRefused: false,
      isFailed: false,
      reason: null,
      operation: null,
      message: null,
      method: "read",
    }) === undefined;
  delete process.env.OPENBOT_WORKSPACE_INSTRUCTIONS_DISABLED;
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
