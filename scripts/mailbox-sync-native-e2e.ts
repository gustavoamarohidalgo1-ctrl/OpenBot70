import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { operations as mailboxSyncOps, sameThreadKeyNative } from "../src/backend/agent/mailbox-sync-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mailbox-sync-native-e2e");

function libraryFile(): "openbot_mailbox_sync.dll" | "libopenbot_mailbox_sync.dylib" | "libopenbot_mailbox_sync.so" {
  if (process.platform === "win32") return "openbot_mailbox_sync.dll";
  if (process.platform === "darwin") return "libopenbot_mailbox_sync.dylib";
  return "libopenbot_mailbox_sync.so";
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
  check("thread-key", () => {
    const key = {
      threadId: "t1",
      revision: 3,
      messageChangeSequence: 7,
      mailboxGeneration: 2,
      liveRevision: 1,
      liveMessageCount: 4,
    };
    assert.strictEqual(sameThreadKeyNative(key, { ...key }, true), true);
    assert.strictEqual(sameThreadKeyNative(key, { ...key, revision: 4 }, true), false);
    assert.strictEqual(sameThreadKeyNative(key, { ...key }, false), false);
  });
  check("open-outgoing", () => {
    assert.strictEqual(mailboxSyncOps.hasOpenOutgoingNative([{ direction: "outgoing", statuses: ["queued"] }]), true);
    assert.strictEqual(mailboxSyncOps.hasOpenOutgoingNative([{ direction: "incoming", statuses: ["queued"] }]), false);
    assert.strictEqual(
      mailboxSyncOps.hasOpenOutgoingNative([{ direction: "outgoing", statuses: ["completed"] }]),
      false,
    );
  });
  check("stored-json", () => {
    assert.strictEqual(mailboxSyncOps.sameStoredJsonNative('{"a":1,"b":[2]}', '{"b":[2],"a":1}'), true);
    assert.strictEqual(mailboxSyncOps.sameStoredJsonNative('{"a":1}', '{"a":2}'), false);
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_MAILBOX_SYNC_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `mailbox sync library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_MAILBOX_SYNC_DISABLED = "1";
  const disabledUndefined =
    sameThreadKeyNative(
      {
        threadId: "t",
        revision: 1,
        messageChangeSequence: null,
        mailboxGeneration: 1,
        liveRevision: undefined,
        liveMessageCount: undefined,
      },
      {
        threadId: "t",
        revision: 1,
        messageChangeSequence: null,
        mailboxGeneration: 1,
        liveRevision: undefined,
        liveMessageCount: undefined,
      },
      true,
    ) === undefined &&
    mailboxSyncOps.hasOpenOutgoingNative([]) === undefined &&
    mailboxSyncOps.sameStoredJsonNative("[]", "[]") === undefined;
  delete process.env.OPENBOT_MAILBOX_SYNC_DISABLED;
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
