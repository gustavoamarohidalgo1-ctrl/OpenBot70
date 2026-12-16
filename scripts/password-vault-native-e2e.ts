import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { VaultStatus } from "@openbot/contracts/ipc";
import { type VaultWebsite, websiteMatchesOrigin } from "../src/backend/password-vault";
import { vaultClosedTextNative, websiteMatchesOriginNative } from "../src/backend/password-vault-native";
import { vaultClosedText } from "../src/backend/vault-items";

const outDir = join(import.meta.dir, "..", ".openbot-build", "password-vault-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_PASSWORD_VAULT_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_PASSWORD_VAULT_DISABLED;
  const native = run();
  process.env.OPENBOT_PASSWORD_VAULT_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_PASSWORD_VAULT_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

function site(url: string, autofill: VaultWebsite["autofill"]): VaultWebsite {
  return { url, autofill };
}

const cases: Array<{ readonly url: string; readonly autofill: VaultWebsite["autofill"]; readonly origin: string }> = [
  { url: "https://example.com", autofill: "never", origin: "https://example.com" },
  { url: "http://example.com", autofill: "anywhere", origin: "http://example.com" },
  { url: "http://example.com:8081", autofill: "anywhere", origin: "http://example.com:8080" },
  { url: "https://example.com", autofill: "anywhere", origin: "http://example.com" },
  { url: "http://example.com:8081", autofill: "anywhere", origin: "https://example.com:8443" },
  { url: "http://example.com", autofill: "anywhere", origin: "https://sub.example.com" },
  { url: "https://example.com", autofill: "exact", origin: "https://example.com" },
  { url: "https://example.com:8443", autofill: "exact", origin: "https://example.com" },
  { url: "https://example.com", autofill: "exact", origin: "https://sub.example.com" },
  { url: "https://example.com:8443", autofill: "anywhere", origin: "https://example.com" },
  { url: "https://example.com", autofill: "anywhere", origin: "https://sub.example.com" },
  { url: "https://other.com", autofill: "anywhere", origin: "https://sub.example.com" },
  { url: "https://localhost:3000", autofill: "anywhere", origin: "https://localhost:4000" },
  { url: "ftp://example.com", autofill: "anywhere", origin: "https://example.com" },
  { url: "https://example.com", autofill: "anywhere", origin: "ftp://example.com" },
  { url: "https://example.com", autofill: "anywhere", origin: "not a url ::" },
  { url: "::bad", autofill: "anywhere", origin: "https://example.com" },
  { url: "example.com/path", autofill: "anywhere", origin: "https://example.com" },
  { url: "https://example.co.uk", autofill: "anywhere", origin: "https://sub.example.co.uk" },
  { url: "https://other.co.uk", autofill: "anywhere", origin: "https://sub.example.co.uk" },
];

for (const [index, entry] of cases.entries()) {
  compare(`match-${index}`, () => websiteMatchesOrigin(site(entry.url, entry.autofill), entry.origin));
}

delete process.env.OPENBOT_PASSWORD_VAULT_DISABLED;
const resolved = { protocol: "https:", host: "example.com", hostname: "example.com", domain: "example.com" };
results.push({
  name: "direct-never-facade",
  pass: websiteMatchesOriginNative({ autofill: "never", page: resolved, saved: resolved }) === false,
});
results.push({
  name: "direct-null-page-facade",
  pass: websiteMatchesOriginNative({ autofill: "anywhere", page: null, saved: resolved }) === false,
});
results.push({
  name: "direct-match-facade",
  pass: websiteMatchesOriginNative({ autofill: "anywhere", page: resolved, saved: resolved }) === true,
});

const closedTextStatuses: readonly (VaultStatus | undefined)[] = [undefined, "ready", "unavailable", "unreadable"];
for (const status of closedTextStatuses) {
  compare(`closed-text-${status ?? "undefined"}`, () => vaultClosedText(status));
  results.push({
    name: `closed-text-direct-${status ?? "undefined"}`,
    pass: vaultClosedTextNative(status) === vaultClosedText(status),
  });
}

delete process.env.OPENBOT_PASSWORD_VAULT_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} password-vault case(s) differ. See ${join(outDir, "report.json")}`);
}
