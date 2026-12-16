import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PROVIDER_ACCOUNT_LABEL_MAX_LENGTH } from "@openbot/contracts/ipc";
import { decodeStoredProviderAccountsFile, withoutPoolAccount } from "../src/backend/agent/provider-account-store";
import { decodeProviderAccountsFileNative } from "../src/backend/agent/provider-account-store-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-account-store-native-e2e");

function libraryFile():
  | "openbot_provider_account_store.dll"
  | "libopenbot_provider_account_store.dylib"
  | "libopenbot_provider_account_store.so" {
  if (process.platform === "win32") return "openbot_provider_account_store.dll";
  if (process.platform === "darwin") return "libopenbot_provider_account_store.dylib";
  return "libopenbot_provider_account_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Decoded = ReturnType<typeof decodeStoredProviderAccountsFile> | ReturnType<typeof withoutPoolAccount>;
type Outcome = { readonly value: Decoded } | { readonly error: string };

function outcome(run: () => Decoded): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

const ACCOUNT = { id: "a0123456789abcdef", provider: "codex", label: null };

const CASES: readonly DecodeCase[] = [
  {
    name: "valid-minimal",
    run: () => outcome(() => decodeStoredProviderAccountsFile({ version: 1, accounts: [ACCOUNT], defaultLabels: {} })),
  },
  {
    name: "excess-keys-stripped",
    run: () =>
      outcome(() =>
        decodeStoredProviderAccountsFile({
          version: 1,
          accounts: [{ ...ACCOUNT, extra: 1 }],
          defaultLabels: { codex: "Work" },
          extraTop: 1,
        }),
      ),
  },
  {
    name: "bad-version-throws",
    run: () => outcome(() => decodeStoredProviderAccountsFile({ version: 2, accounts: [], defaultLabels: {} })),
  },
  {
    name: "bad-provider-throws",
    run: () =>
      outcome(() =>
        decodeStoredProviderAccountsFile({
          version: 1,
          accounts: [{ ...ACCOUNT, provider: "acp" }],
          defaultLabels: {},
        }),
      ),
  },
  {
    name: "bad-id-throws",
    run: () =>
      outcome(() =>
        decodeStoredProviderAccountsFile({
          version: 1,
          accounts: [{ ...ACCOUNT, id: "xyz" }],
          defaultLabels: {},
        }),
      ),
  },
  {
    name: "missing-label-throws",
    run: () =>
      outcome(() =>
        decodeStoredProviderAccountsFile({
          version: 1,
          accounts: [{ id: ACCOUNT.id, provider: "codex" }],
          defaultLabels: {},
        }),
      ),
  },
  {
    name: "label-too-long-throws",
    run: () =>
      outcome(() =>
        decodeStoredProviderAccountsFile({
          version: 1,
          accounts: [{ ...ACCOUNT, label: "x".repeat(PROVIDER_ACCOUNT_LABEL_MAX_LENGTH + 1) }],
          defaultLabels: {},
        }),
      ),
  },
  {
    name: "pools-valid",
    run: () =>
      outcome(() =>
        decodeStoredProviderAccountsFile({
          version: 1,
          accounts: [ACCOUNT],
          defaultLabels: {},
          pools: { codex: { leftOut: ["default", ACCOUNT.id], strategy: "round-robin" } },
          liveVoiceAccount: "default",
        }),
      ),
  },
  {
    name: "pools-bad-leftout-throws",
    run: () =>
      outcome(() =>
        decodeStoredProviderAccountsFile({
          version: 1,
          accounts: [],
          defaultLabels: {},
          pools: { codex: { leftOut: ["bogus"] } },
        }),
      ),
  },
  {
    name: "without-pool-removes",
    run: () =>
      outcome(() =>
        withoutPoolAccount(
          {
            codex: { leftOut: ["default", ACCOUNT.id], strategy: "round-robin" },
            claude: { leftOut: [ACCOUNT.id] },
          },
          ACCOUNT.id,
        ),
      ),
  },
  {
    name: "without-pool-no-match",
    run: () => outcome(() => withoutPoolAccount({ codex: { leftOut: ["default"] } }, ACCOUNT.id)),
  },
  {
    name: "without-pool-empty",
    run: () => outcome(() => withoutPoolAccount({}, ACCOUNT.id)),
  },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_PROVIDER_ACCOUNT_STORE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_PROVIDER_ACCOUNT_STORE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_PROVIDER_ACCOUNT_STORE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_PROVIDER_ACCOUNT_STORE_DISABLED;
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_PROVIDER_ACCOUNT_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `provider account store library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  let directPass =
    decodeProviderAccountsFileNative({ version: 1, accounts: [ACCOUNT], defaultLabels: {} })?.accounts[0]?.id ===
    ACCOUNT.id;
  process.env.OPENBOT_PROVIDER_ACCOUNT_STORE_DISABLED = "1";
  directPass =
    directPass && decodeProviderAccountsFileNative({ version: 1, accounts: [], defaultLabels: {} }) === undefined;
  delete process.env.OPENBOT_PROVIDER_ACCOUNT_STORE_DISABLED;
  results.push({ name: "direct-native-and-disabled", pass: directPass });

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
