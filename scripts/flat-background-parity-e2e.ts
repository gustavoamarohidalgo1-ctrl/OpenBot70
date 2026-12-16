import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { clearFlatBackground } from "../src/backend/workflows/flat-background";
import { clearFlatBackgroundNative } from "../src/backend/workflows/flat-background-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/flat-background-parity-e2e");
const CHILD_ENV = "FLAT_BACKGROUND_PARITY_CHILD";

function libraryFile():
  | "openbot_flat_background.dll"
  | "libopenbot_flat_background.dylib"
  | "libopenbot_flat_background.so" {
  if (process.platform === "win32") return "openbot_flat_background.dll";
  if (process.platform === "darwin") return "libopenbot_flat_background.dylib";
  return "libopenbot_flat_background.so";
}

interface ImageCase {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

function solid(width: number, height: number, rgba: readonly [number, number, number, number]): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  for (let index = 0; index < width * height; index += 1) pixels.set(rgba, index * 4);
  return pixels;
}

function withPixel(
  pixels: Uint8Array,
  width: number,
  x: number,
  y: number,
  rgba: readonly [number, number, number, number],
): Uint8Array {
  pixels.set(rgba, (y * width + x) * 4);
  return pixels;
}

function patterned(width: number, height: number): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  let state = 22222;
  const next = (): number => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state % 256;
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const edge = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
      if (edge) pixels.set([240, 245, 250, 255], offset);
      else if (x >= 10 && x < 20 && y >= 8 && y < 18) pixels.set([next(), next(), next(), 255], offset);
      else pixels.set([230 + (next() % 16), 235 + (next() % 16), 240 + (next() % 16), 255], offset);
    }
  }
  return pixels;
}

function cases(): ImageCase[] {
  const white = solid(16, 16, [255, 255, 255, 255]);
  const gray = solid(12, 12, [128, 128, 128, 255]);
  const object = solid(16, 16, [200, 200, 200, 255]);
  for (let y = 6; y < 10; y += 1) for (let x = 6; x < 10; x += 1) withPixel(object, 16, x, y, [10, 10, 10, 255]);
  const halfAlpha = withPixel(solid(16, 16, [255, 255, 255, 255]), 16, 8, 0, [171, 255, 255, 255]);
  const spill = withPixel(solid(16, 16, [255, 128, 128, 255]), 16, 8, 8, [255, 60, 60, 255]);
  const split = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) split.set(x < 8 ? [0, 0, 0, 255] : [255, 255, 255, 255], (y * 16 + x) * 4);
  }
  const translucent = withPixel(solid(8, 8, [255, 255, 255, 255]), 8, 4, 4, [255, 255, 255, 100]);
  return [
    { name: "flat-white", width: 16, height: 16, pixels: white },
    { name: "flat-gray-all-strong", width: 12, height: 12, pixels: gray },
    { name: "flat-with-object", width: 16, height: 16, pixels: object },
    { name: "half-alpha-edge", width: 16, height: 16, pixels: halfAlpha },
    { name: "spill", width: 16, height: 16, pixels: spill },
    { name: "split-edge-not-flat", width: 16, height: 16, pixels: split },
    { name: "translucent-input", width: 8, height: 8, pixels: translucent },
    { name: "too-small", width: 2, height: 2, pixels: solid(2, 2, [255, 255, 255, 255]) },
    { name: "short-buffer", width: 4, height: 4, pixels: new Uint8Array(10).fill(255) },
    { name: "patterned-64x48", width: 64, height: 48, pixels: patterned(64, 48) },
  ];
}

interface CaseResult {
  readonly name: string;
  readonly cleared: boolean;
  readonly pixelsBase64: string;
}

function runNativeCases(): CaseResult[] {
  return cases().map((entry) => {
    const pixels = Uint8Array.from(entry.pixels);
    const cleared = clearFlatBackgroundNative(pixels, entry.width, entry.height);
    return { name: entry.name, cleared, pixelsBase64: Buffer.from(pixels).toString("base64") };
  });
}

function runChildDisabled(): CaseResult[] {
  const env: NodeJS.ProcessEnv = { ...process.env, [CHILD_ENV]: "1", OPENBOT_FLAT_BACKGROUND_DISABLED: "1" };
  const child = spawnSync(process.execPath, [resolve(import.meta.dirname, "flat-background-parity-e2e.ts")], {
    env,
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(child.status, 0, `disabled child failed: ${child.stderr}`);
  const lines = child.stdout.trim().split("\n").filter(Boolean);
  const last = lines.at(-1);
  assert.ok(last, "disabled child produced no output");
  const parsed = JSON.parse(last);
  assert.ok(isDynamicRecord(parsed) && Array.isArray(parsed.results), "disabled child output shape");
  return parsed.results.map((entry) => {
    assert.ok(
      isDynamicRecord(entry) &&
        typeof entry.name === "string" &&
        typeof entry.cleared === "boolean" &&
        typeof entry.pixelsBase64 === "string",
      "disabled child result shape",
    );
    return { name: entry.name, cleared: entry.cleared, pixelsBase64: entry.pixelsBase64 };
  });
}

async function main(): Promise<void> {
  if (process.env[CHILD_ENV] === "1") {
    process.stdout.write(`${JSON.stringify({ results: runNativeCases() })}\n`);
    return;
  }
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_FLAT_BACKGROUND_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `flat background library not found at ${libraryPath}`);

  const names: string[] = [];
  for (const entry of cases()) {
    const expectedPixels = Uint8Array.from(entry.pixels);
    const expected = clearFlatBackground(expectedPixels, entry.width, entry.height);
    const actualPixels = Uint8Array.from(entry.pixels);
    const actual = clearFlatBackgroundNative(actualPixels, entry.width, entry.height);
    assert.equal(actual, expected, `${entry.name} cleared flag differs`);
    assert.deepEqual([...actualPixels], [...expectedPixels], `${entry.name} pixels differ`);
    names.push(entry.name);
  }

  assert.equal(
    clearFlatBackground(Uint8Array.from(solid(16, 16, [255, 255, 255, 255])), 16, 16),
    true,
    "flat white fixture",
  );
  const probe = Uint8Array.from(solid(16, 16, [255, 255, 255, 255]));
  assert.equal(clearFlatBackgroundNative(probe, 16, 16), true, "flat white native fixture");
  assert.ok(
    probe.every((byte) => byte === 0),
    "flat white native pixels not cleared",
  );

  const nativeResults = runNativeCases();
  const disabledResults = runChildDisabled();
  assert.deepEqual(disabledResults, nativeResults, "native and disabled results differ");
  names.push("disabled-fallback");

  const report = { ok: true, libraryPath, cases: names, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, scenariosEqual: true, cases: names })}\n`);
  process.exit(0);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
