import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  catalogFreshNative,
  distinctNamesNative,
  priceCacheFreshNative,
  priceEvictionNative,
  serviceModelsKindNative,
} from "../src/backend/workflows/media-catalog-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/media-catalog-native-e2e");

function libraryFile(): "openbot_media_catalog.dll" | "libopenbot_media_catalog.dylib" | "libopenbot_media_catalog.so" {
  if (process.platform === "win32") return "openbot_media_catalog.dll";
  if (process.platform === "darwin") return "libopenbot_media_catalog.dylib";
  return "libopenbot_media_catalog.so";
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
  check("distinct-names", () => {
    assert.deepStrictEqual(
      distinctNamesNative([
        { name: "Zoom", providerModel: "zoom-v1" },
        { name: "Zoom", providerModel: "zoom-v2" },
        { name: "Solo", providerModel: "solo-1" },
      ]),
      ["Zoom · zoom-v1", "Zoom · zoom-v2", "Solo"],
    );
  });
  check("cache-decisions", () => {
    assert.strictEqual(serviceModelsKindNative(false, false), "empty");
    assert.strictEqual(serviceModelsKindNative(true, true), "entries");
    assert.strictEqual(serviceModelsKindNative(true, false), "fixed");
    assert.strictEqual(priceCacheFreshNative(1000, 1500, 600), true);
    assert.strictEqual(priceCacheFreshNative(1000, 2000, 600), false);
    assert.strictEqual(priceCacheFreshNative(null, 1500, 600), false);
    assert.strictEqual(priceEvictionNative(300, 300), true);
    assert.strictEqual(priceEvictionNative(299, 300), false);
    assert.strictEqual(catalogFreshNative({ listedPresent: true, urlMatches: true, ageMs: 10, ttl: 100 }), true);
    assert.strictEqual(catalogFreshNative({ listedPresent: true, urlMatches: false, ageMs: 10, ttl: 100 }), false);
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_MEDIA_CATALOG_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `media catalog library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_MEDIA_CATALOG_DISABLED = "1";
  const disabledUndefined =
    distinctNamesNative([]) === undefined &&
    serviceModelsKindNative(true, true) === undefined &&
    priceCacheFreshNative(1, 2, 3) === undefined &&
    priceEvictionNative(1, 2) === undefined &&
    catalogFreshNative({ listedPresent: true, urlMatches: true, ageMs: 0, ttl: 1 }) === undefined;
  delete process.env.OPENBOT_MEDIA_CATALOG_DISABLED;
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
