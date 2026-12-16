import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { drawableDecisionNative, isGifNative, webpDrawableNative } from "../src/backend/agent/avatar-file-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/avatar-file-native-e2e");

function libraryFile(): "openbot_avatar_file.dll" | "libopenbot_avatar_file.dylib" | "libopenbot_avatar_file.so" {
  if (process.platform === "win32") return "openbot_avatar_file.dll";
  if (process.platform === "darwin") return "libopenbot_avatar_file.dylib";
  return "libopenbot_avatar_file.so";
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
  check("gif-and-webp", () => {
    assert.strictEqual(isGifNative([0x47, 0x49, 0x46, 0x38]), true);
    assert.strictEqual(isGifNative([0x47, 0x49, 0x46, 0x37]), false);
    assert.strictEqual(isGifNative([0x47, 0x49]), false);
    assert.strictEqual(webpDrawableNative(20, 12), true);
    assert.strictEqual(webpDrawableNative(19, 12), false);
    assert.strictEqual(
      drawableDecisionNative({ mimeType: "image/png", webpOk: null, hasDecode: false, decodeOk: null }),
      true,
    );
    assert.strictEqual(
      drawableDecisionNative({ mimeType: "image/png", webpOk: null, hasDecode: true, decodeOk: false }),
      false,
    );
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_AVATAR_FILE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `avatar file library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_AVATAR_FILE_DISABLED = "1";
  const disabledUndefined =
    isGifNative([1, 2, 3, 4]) === undefined &&
    webpDrawableNative(10, 1) === undefined &&
    drawableDecisionNative({ mimeType: "image/png", webpOk: null, hasDecode: false, decodeOk: null }) === undefined;
  delete process.env.OPENBOT_AVATAR_FILE_DISABLED;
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
