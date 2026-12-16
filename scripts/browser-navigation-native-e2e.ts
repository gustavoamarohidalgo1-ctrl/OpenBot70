import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BrowserTarget } from "@openbot/contracts/ipc";
import { describeBrowserTarget } from "../src/backend/browser-navigation";
import { committedTimeoutNative, describeBrowserTargetNative } from "../src/backend/browser-navigation-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-navigation-native-e2e");

function libraryFile():
  | "openbot_browser_navigation.dll"
  | "libopenbot_browser_navigation.dylib"
  | "libopenbot_browser_navigation.so" {
  if (process.platform === "win32") return "openbot_browser_navigation.dll";
  if (process.platform === "darwin") return "libopenbot_browser_navigation.dylib";
  return "libopenbot_browser_navigation.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

const CASES: readonly { readonly name: string; readonly target: BrowserTarget }[] = [
  { name: "ref-basic", target: { kind: "ref", ref: "e12", revision: 3 } },
  { name: "role-plain", target: { kind: "role", role: "button" } },
  { name: "role-named", target: { kind: "role", role: "button", name: "Save" } },
  { name: "role-named-nth", target: { kind: "role", role: "link", name: "Docs", nth: 2 } },
  { name: "role-empty-name", target: { kind: "role", role: "link", name: "" } },
  { name: "role-nth-zero", target: { kind: "role", role: "link", nth: 0 } },
  { name: "text-basic", target: { kind: "text", text: "Click me" } },
  { name: "text-nth", target: { kind: "text", text: "Click me", nth: 4 } },
  { name: "css-basic", target: { kind: "css", selector: "#main > div" } },
  { name: "css-nth", target: { kind: "css", selector: ".item", nth: 1 } },
  { name: "point-basic", target: { kind: "point", x: 120, y: 45 } },
  { name: "point-float", target: { kind: "point", x: 10.5, y: 20.25 } },
];

function compare(name: string, target: BrowserTarget): void {
  process.env.OPENBOT_BROWSER_NAVIGATION_DISABLED = "1";
  const expected = describeBrowserTarget(target);
  delete process.env.OPENBOT_BROWSER_NAVIGATION_DISABLED;
  const native = describeBrowserTarget(target);
  process.env.OPENBOT_BROWSER_NAVIGATION_DISABLED = "1";
  const fallback = describeBrowserTarget(target);
  delete process.env.OPENBOT_BROWSER_NAVIGATION_DISABLED;
  results.push({ name, pass: native === expected && fallback === expected });
}

function directChecks(): void {
  let pass = true;
  try {
    assert.strictEqual(committedTimeoutNative(true, true), true);
    assert.strictEqual(committedTimeoutNative(true, false), false);
    assert.strictEqual(committedTimeoutNative(false, true), false);
    assert.strictEqual(describeBrowserTargetNative({ kind: "css", selector: "div" }), "css div");
  } catch {
    pass = false;
  }
  process.env.OPENBOT_BROWSER_NAVIGATION_DISABLED = "1";
  const disabledUndefined =
    committedTimeoutNative(true, true) === undefined &&
    describeBrowserTargetNative({ kind: "point", x: 1, y: 2 }) === undefined;
  delete process.env.OPENBOT_BROWSER_NAVIGATION_DISABLED;
  results.push({ name: "direct-checks", pass: pass && disabledUndefined });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_BROWSER_NAVIGATION_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `browser navigation library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry.name, entry.target);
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
