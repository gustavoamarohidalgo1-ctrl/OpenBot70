import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isString } from "@openbot/contracts/runtime-values";
import { cut } from "../src/backend/crm/crm-source-store";
import { crmCutNative, crmSourceEmailsNative } from "../src/backend/crm/crm-source-store-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/crm-source-store-native-e2e");

function libraryFile():
  | "openbot_crm_source_store.dll"
  | "libopenbot_crm_source_store.dylib"
  | "libopenbot_crm_source_store.so" {
  if (process.platform === "win32") return "openbot_crm_source_store.dll";
  if (process.platform === "darwin") return "libopenbot_crm_source_store.dylib";
  return "libopenbot_crm_source_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

interface CutCase {
  readonly name: string;
  readonly value: string;
  readonly limit: number;
}

const CUT_CASES: readonly CutCase[] = [
  { name: "trim-and-slice", value: "  hello world  ", limit: 5 },
  { name: "slice-then-trim", value: "hello world", limit: 6 },
  { name: "limit-zero", value: "hello", limit: 0 },
  { name: "limit-larger-than-text", value: "  abc ", limit: 100 },
  { name: "unicode-accent", value: "café au lait", limit: 4 },
  { name: "astral-exact-units", value: "👍👍👍", limit: 4 },
  { name: "astral-split-fallback", value: "a👍bc", limit: 2 },
  { name: "bom-trim", value: "\uFEFF hello \uFEFF", limit: 100 },
];

function compareCut(entry: CutCase): void {
  process.env.OPENBOT_CRM_SOURCE_STORE_DISABLED = "1";
  const expected = cut(entry.value, entry.limit);
  delete process.env.OPENBOT_CRM_SOURCE_STORE_DISABLED;
  const native = cut(entry.value, entry.limit);
  process.env.OPENBOT_CRM_SOURCE_STORE_DISABLED = "1";
  const fallback = cut(entry.value, entry.limit);
  delete process.env.OPENBOT_CRM_SOURCE_STORE_DISABLED;
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

function expectedEmails(contactEmail: unknown, billingEmail: unknown): string[] {
  return [
    ...new Set(
      [contactEmail, billingEmail]
        .filter(isString)
        .map((value) => value.trim().toLowerCase())
        .filter((value) => value !== ""),
    ),
  ];
}

interface EmailCase {
  readonly name: string;
  readonly contactEmail: unknown;
  readonly billingEmail: unknown;
}

const EMAIL_CASES: readonly EmailCase[] = [
  { name: "emails-dedup-lowercase", contactEmail: " A@X.COM ", billingEmail: "a@x.com" },
  { name: "emails-null-and-value", contactEmail: null, billingEmail: " B@y.com" },
  { name: "emails-non-string-skipped", contactEmail: 5, billingEmail: "C@Z.com" },
  { name: "emails-empty-both", contactEmail: "", billingEmail: "  " },
  { name: "emails-accent-lowercase", contactEmail: "Ä@X.COM", billingEmail: null },
];

function compareEmails(entry: EmailCase): void {
  const expected = expectedEmails(entry.contactEmail, entry.billingEmail);
  const native = crmSourceEmailsNative(entry.contactEmail, entry.billingEmail);
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
  } catch {
    pass = false;
  }
  process.env.OPENBOT_CRM_SOURCE_STORE_DISABLED = "1";
  const disabledResult = crmSourceEmailsNative(entry.contactEmail, entry.billingEmail);
  delete process.env.OPENBOT_CRM_SOURCE_STORE_DISABLED;
  pass = pass && disabledResult === undefined;
  results.push({ name: entry.name, pass });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_CRM_SOURCE_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `crm source store library not found at ${libraryPath}`);

  for (const entry of CUT_CASES) compareCut(entry);
  for (const entry of EMAIL_CASES) compareEmails(entry);

  let directPass = crmCutNative("  hello world ", 5) === "hello";
  process.env.OPENBOT_CRM_SOURCE_STORE_DISABLED = "1";
  directPass = directPass && crmCutNative("hello", 3) === undefined && cut("hello", 3) === "hel";
  delete process.env.OPENBOT_CRM_SOURCE_STORE_DISABLED;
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
