import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  failedMessageNative,
  liveCheckNative,
  pragmaSqlNative,
  workerDataValidNative,
} from "../src/backend/database/conversation-search-worker-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/conversation-search-worker-native-e2e");

function libraryFile():
  | "openbot_conversation_search_worker.dll"
  | "libopenbot_conversation_search_worker.dylib"
  | "libopenbot_conversation_search_worker.so" {
  if (process.platform === "win32") return "openbot_conversation_search_worker.dll";
  if (process.platform === "darwin") return "libopenbot_conversation_search_worker.dylib";
  return "libopenbot_conversation_search_worker.so";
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
  check("worker-data", () => {
    assert.strictEqual(
      workerDataValidNative({ isRecord: true, databasePathIsString: true, hasCancelFlag: true }),
      true,
    );
    assert.strictEqual(
      workerDataValidNative({ isRecord: true, databasePathIsString: false, hasCancelFlag: true }),
      false,
    );
    assert.deepStrictEqual(pragmaSqlNative({ busyTimeoutMs: 5000, cacheSizeKib: 65536 }), {
      busySql: "PRAGMA busy_timeout = 5000",
      cacheSql: "PRAGMA cache_size = -65536",
    });
  });
  check("live-and-failed", () => {
    assert.strictEqual(liveCheckNative(3, 3), true);
    assert.strictEqual(liveCheckNative(3, 4), false);
    assert.strictEqual(failedMessageNative("boom"), "boom");
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_CONVERSATION_SEARCH_WORKER_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `conversation search worker library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_CONVERSATION_SEARCH_WORKER_DISABLED = "1";
  const disabledUndefined =
    workerDataValidNative({ isRecord: true, databasePathIsString: true, hasCancelFlag: true }) === undefined &&
    pragmaSqlNative({ busyTimeoutMs: 1, cacheSizeKib: 1 }) === undefined &&
    failedMessageNative("x") === undefined &&
    liveCheckNative(1, 1) === undefined;
  delete process.env.OPENBOT_CONVERSATION_SEARCH_WORKER_DISABLED;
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
