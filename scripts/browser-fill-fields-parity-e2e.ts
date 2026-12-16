import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { FILL_FIELD_STATE_FUNCTION } from "../src/backend/browser-fill-fields";
import { fillFieldStateFunctionNative } from "../src/backend/browser-fill-fields-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-fill-fields-parity-e2e");
const CHILD_ENV = "BROWSER_FILL_FIELDS_PARITY_CHILD";

function libraryFile():
  | "openbot_browser_fill_fields.dll"
  | "libopenbot_browser_fill_fields.dylib"
  | "libopenbot_browser_fill_fields.so" {
  if (process.platform === "win32") return "openbot_browser_fill_fields.dll";
  if (process.platform === "darwin") return "libopenbot_browser_fill_fields.dylib";
  return "libopenbot_browser_fill_fields.so";
}

function runChildDisabled(): string {
  const env: NodeJS.ProcessEnv = { ...process.env, [CHILD_ENV]: "1", OPENBOT_BROWSER_FILL_FIELDS_DISABLED: "1" };
  const child = spawnSync(process.execPath, [resolve(import.meta.dirname, "browser-fill-fields-parity-e2e.ts")], {
    env,
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(child.status, 0, `disabled child failed: ${child.stderr}`);
  const lines = child.stdout.trim().split("\n").filter(Boolean);
  const last = lines.at(-1);
  assert.ok(last, "disabled child produced no output");
  const parsed = JSON.parse(last);
  assert.ok(isDynamicRecord(parsed) && typeof parsed.template === "string", "disabled child output shape");
  return parsed.template;
}

async function main(): Promise<void> {
  if (process.env[CHILD_ENV] === "1") {
    process.stdout.write(`${JSON.stringify({ template: FILL_FIELD_STATE_FUNCTION })}\n`);
    return;
  }
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_BROWSER_FILL_FIELDS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `browser fill fields library not found at ${libraryPath}`);

  const expected = runChildDisabled();
  const native = fillFieldStateFunctionNative();
  assert.notEqual(native, undefined, "native template engaged");
  assert.equal(native, expected, "native template differs from TypeScript template");
  assert.equal(FILL_FIELD_STATE_FUNCTION, expected, "module template differs from TypeScript template");

  const results = [{ name: "fill-field-state-function", pass: true }];
  const report = { ok: true, libraryPath, total: results.length, failed: 0, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: 0 })}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
