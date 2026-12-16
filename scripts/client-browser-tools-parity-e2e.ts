import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BrowserTarget } from "@openbot/contracts/ipc";
import type { ClientBrowserFailureCode, ClientBrowserTarget } from "@openbot/contracts/team-protocol/client-browser-v1";
import { ClientBrowserFailed } from "../src/backend/agent/client-browser-tools";
import { clientBrowserFailureKindNative, clientTargetNative } from "../src/backend/agent/client-browser-tools-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/client-browser-tools-parity-e2e");

function libraryFile():
  | "openbot_client_browser_tools.dll"
  | "libopenbot_client_browser_tools.dylib"
  | "libopenbot_client_browser_tools.so" {
  if (process.platform === "win32") return "openbot_client_browser_tools.dll";
  if (process.platform === "darwin") return "libopenbot_client_browser_tools.dylib";
  return "libopenbot_client_browser_tools.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function referenceTarget(target: BrowserTarget): ClientBrowserTarget | string {
  if (target.kind === "ref") return { ref: target.ref };
  if (target.kind === "point") return { x: target.x, y: target.y };
  if (target.kind === "role") return "On a Chrome tab, use a ref, text, css or point target.";
  if (target.nth !== undefined) return "On a Chrome tab, a target has no nth: use a ref or a more exact selector.";
  return target.kind === "css" ? { css: target.selector } : { text: target.text };
}

const EXTENSION_LATE = "The command took too long, and the agent was told that it did not run.";

function referenceFailureKind(code: ClientBrowserFailureCode, message: string): "code" | "message" | "failed" {
  if (!message) return "code";
  if (code === "failed") return "failed";
  return code === "timeout" && message !== EXTENSION_LATE ? "message" : "code";
}

const TARGET_CASES: readonly { readonly name: string; readonly target: BrowserTarget }[] = [
  { name: "target-ref", target: { kind: "ref", ref: "3:main:7", revision: 3 } },
  { name: "target-point", target: { kind: "point", x: 10, y: 20 } },
  { name: "target-role", target: { kind: "role", role: "button", name: "Save" } },
  { name: "target-role-nth", target: { kind: "role", role: "button", nth: 2 } },
  { name: "target-css", target: { kind: "css", selector: "#save" } },
  { name: "target-css-nth", target: { kind: "css", selector: "#save", nth: 1 } },
  { name: "target-css-nth-zero", target: { kind: "css", selector: "#save", nth: 0 } },
  { name: "target-text", target: { kind: "text", text: "Save changes" } },
  { name: "target-text-exact", target: { kind: "text", text: "Save", exact: true } },
  { name: "target-text-nth", target: { kind: "text", text: "Save", nth: 3 } },
];

const FAILURE_CASES: readonly {
  readonly name: string;
  readonly code: ClientBrowserFailureCode;
  readonly message: string;
}[] = [
  { name: "failure-empty-denied", code: "denied", message: "" },
  { name: "failure-empty-failed", code: "failed", message: "" },
  { name: "failure-failed-detail", code: "failed", message: "boom happened" },
  { name: "failure-timeout-detail", code: "timeout", message: "extension slow" },
  { name: "failure-timeout-late", code: "timeout", message: EXTENSION_LATE },
  { name: "failure-denied-detail", code: "denied", message: "some detail" },
  { name: "failure-not-found-detail", code: "not-found", message: "gone" },
  { name: "failure-not-shared-empty", code: "not-shared", message: "" },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_CLIENT_BROWSER_TOOLS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `client browser tools library not found at ${libraryPath}`);

  for (const entry of TARGET_CASES) {
    const expected = referenceTarget(entry.target);
    const native = clientTargetNative(entry.target);
    assert.notEqual(native, undefined, `${entry.name} native engaged`);
    results.push({ name: entry.name, pass: JSON.stringify(expected) === JSON.stringify(native) });
  }

  for (const entry of FAILURE_CASES) {
    const error = new ClientBrowserFailed({ code: entry.code, message: entry.message });
    const native = clientBrowserFailureKindNative(error);
    assert.notEqual(native, undefined, `${entry.name} native engaged`);
    results.push({
      name: entry.name,
      pass:
        native !== undefined &&
        native.kind === referenceFailureKind(entry.code, entry.message) &&
        native.code === entry.code,
    });
    process.env.OPENBOT_CLIENT_BROWSER_TOOLS_DISABLED = "1";
    const disabled = clientBrowserFailureKindNative(error);
    delete process.env.OPENBOT_CLIENT_BROWSER_TOOLS_DISABLED;
    assert.equal(disabled, undefined, `${entry.name} disabled fallback`);
  }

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
