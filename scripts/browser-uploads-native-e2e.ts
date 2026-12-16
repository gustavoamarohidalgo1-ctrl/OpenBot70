import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { uploadKeyNative } from "../src/backend/agent/browser-uploads-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-uploads-native-e2e");

function libraryFile():
  | "openbot_browser_uploads.dll"
  | "libopenbot_browser_uploads.dylib"
  | "libopenbot_browser_uploads.so" {
  if (process.platform === "win32") return "openbot_browser_uploads.dll";
  if (process.platform === "darwin") return "libopenbot_browser_uploads.dylib";
  return "libopenbot_browser_uploads.so";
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
  check("upload-key", () => {
    assert.strictEqual(
      uploadKeyNative({
        settledMs: 5000,
        stats: [
          {
            inoZero: false,
            ageMs: 9000,
            base: "a.txt",
            dev: "1",
            ino: "42",
            size: "100",
            mtimeNs: "1700000000000000000",
            ctimeNs: "1700000001000000000",
          },
        ],
      }),
      '[["a.txt","1","42","100","1700000000000000000","1700000001000000000"]]',
    );
    assert.strictEqual(
      uploadKeyNative({
        settledMs: 5000,
        stats: [
          {
            inoZero: false,
            ageMs: 100,
            base: "a.txt",
            dev: "1",
            ino: "42",
            size: "100",
            mtimeNs: "1",
            ctimeNs: "2",
          },
        ],
      }),
      null,
    );
    assert.strictEqual(
      uploadKeyNative({
        settledMs: 5000,
        stats: [
          {
            inoZero: true,
            ageMs: 90000,
            base: "a.txt",
            dev: "1",
            ino: "0",
            size: "100",
            mtimeNs: "1",
            ctimeNs: "2",
          },
        ],
      }),
      null,
    );
    assert.strictEqual(uploadKeyNative({ settledMs: 5000, stats: [] }), "[]");
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_BROWSER_UPLOADS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `browser uploads library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_BROWSER_UPLOADS_DISABLED = "1";
  const disabledUndefined = uploadKeyNative({ settledMs: 5000, stats: [] }) === undefined;
  delete process.env.OPENBOT_BROWSER_UPLOADS_DISABLED;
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
