import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { operations as bootRecoveryOps } from "../src/backend/agent/boot-recovery-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/boot-recovery-native-e2e");

function libraryFile(): "openbot_boot_recovery.dll" | "libopenbot_boot_recovery.dylib" | "libopenbot_boot_recovery.so" {
  if (process.platform === "win32") return "openbot_boot_recovery.dll";
  if (process.platform === "darwin") return "libopenbot_boot_recovery.dylib";
  return "libopenbot_boot_recovery.so";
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
  check("chain-classification", () => {
    const none = { lineTooLong: false, codexMissing: false, missingPi: false };
    const longLine = { lineTooLong: true, codexMissing: false, missingPi: false };
    const codexMissing = { lineTooLong: false, codexMissing: true, missingPi: false };
    assert.strictEqual(bootRecoveryOps.chainHasUnreadableNative([none, longLine]), true);
    assert.strictEqual(bootRecoveryOps.chainHasUnreadableNative([none]), false);
    assert.strictEqual(bootRecoveryOps.chainHasMissingNative([none, codexMissing]), true);
    assert.strictEqual(bootRecoveryOps.chainHasMissingNative([longLine]), false);
    assert.strictEqual(bootRecoveryOps.chainHasUnreadableNative([]), false);
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_BOOT_RECOVERY_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `boot recovery library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_BOOT_RECOVERY_DISABLED = "1";
  const disabledUndefined =
    bootRecoveryOps.chainHasUnreadableNative([]) === undefined &&
    bootRecoveryOps.chainHasMissingNative([]) === undefined;
  delete process.env.OPENBOT_BOOT_RECOVERY_DISABLED;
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
