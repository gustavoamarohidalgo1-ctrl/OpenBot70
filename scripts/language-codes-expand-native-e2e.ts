import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expandLanguageCodes } from "../src/backend/browser-policy-decisions";
import { expandLanguageCodesNative } from "../src/backend/language-codes-expand-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "language-codes-expand-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
}

function withDisabled<T>(run: () => T): T {
  process.env.OPENBOT_LANGUAGE_CODES_EXPAND_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_LANGUAGE_CODES_EXPAND_DISABLED;
  }
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: Case[] = [
  {
    name: "expand-basic",
    run: () => expandLanguageCodes(["en-US", "fr-FR"]),
    native: () => expandLanguageCodesNative(["en-US", "fr-FR"]),
  },
  {
    name: "expand-same-base",
    run: () => expandLanguageCodes(["en-US", "en-GB"]),
    native: () => expandLanguageCodesNative(["en-US", "en-GB"]),
  },
  {
    name: "expand-plain",
    run: () => expandLanguageCodes(["en", "de"]),
    native: () => expandLanguageCodesNative(["en", "de"]),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = withDisabled(() => entry.run());
  const native = entry.native();
  const wired = entry.run();
  const fallback = withDisabled(() => entry.run());
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
}

const failed = results.filter((entry) => !entry.pass);
const report = {
  total: results.length,
  failed: failed.length,
  nativeUsed: results.filter((entry) => entry.nativeUsed).length,
  cases: results,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(
  `${JSON.stringify({ total: report.total, failed: report.failed, nativeUsed: report.nativeUsed }, null, 2)}\n`,
);
if (report.failed > 0) {
  throw new Error(
    `${report.failed} language-codes-expand-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
