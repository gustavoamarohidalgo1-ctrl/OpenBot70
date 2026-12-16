import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { websiteUrl } from "../src/backend/password-vault";
import { websiteUrlKindNative } from "../src/backend/website-url-native";

function nativeWebsiteUrl(value: string): URL | null | undefined {
  const trimmed = value.trim();
  const kind = websiteUrlKindNative(trimmed);
  if (kind === undefined) return undefined;
  if (kind.empty) return null;
  try {
    return new URL(kind.hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "website-url-native-e2e");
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
  process.env.OPENBOT_WEBSITE_URL_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_WEBSITE_URL_DISABLED;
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
    name: "empty",
    run: () => websiteUrl(""),
    native: () => nativeWebsiteUrl(""),
  },
  {
    name: "spaces-only",
    run: () => websiteUrl("   "),
    native: () => nativeWebsiteUrl("   "),
  },
  {
    name: "bare-host",
    run: () => websiteUrl("example.com"),
    native: () => nativeWebsiteUrl("example.com"),
  },
  {
    name: "https-url",
    run: () => websiteUrl("https://example.com/path"),
    native: () => nativeWebsiteUrl("https://example.com/path"),
  },
  {
    name: "ftp-url",
    run: () => websiteUrl("ftp://example.com"),
    native: () => nativeWebsiteUrl("ftp://example.com"),
  },
  {
    name: "digit-scheme",
    run: () => websiteUrl("1http://example.com"),
    native: () => nativeWebsiteUrl("1http://example.com"),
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
  throw new Error(`${report.failed} website-url-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
