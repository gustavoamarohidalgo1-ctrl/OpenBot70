import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { signInPageAllNative, signInPageDecisionNative } from "../src/backend/agent/mcp-sign-in-page-native";
import { getString } from "../src/backend/protocol";

function mcpSignInPageDecision(params: unknown): { url: string; address: string } | null {
  const native = signInPageAllNative(getString(params, "url"));
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "mcp-sign-in-page-native-e2e");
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
  process.env.OPENBOT_MCP_SIGN_IN_PAGE_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_MCP_SIGN_IN_PAGE_DISABLED;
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
    name: "signin-page-ok",
    run: () => mcpSignInPageDecision({ url: "https://example.com/login?x=1" }),
    native: () =>
      signInPageDecisionNative({
        present: true,
        href: "https://example.com/login?x=1",
        protocol: "https:",
        hostname: "example.com",
        hasUsername: false,
        hasPassword: false,
        origin: "https://example.com",
        pathname: "/login",
      }),
  },
  {
    name: "signin-page-http",
    run: () => mcpSignInPageDecision({ url: "http://example.com/login" }),
    native: () =>
      signInPageDecisionNative({
        present: true,
        href: "http://example.com/login",
        protocol: "http:",
        hostname: "example.com",
        hasUsername: false,
        hasPassword: false,
        origin: "http://example.com",
        pathname: "/login",
      }),
  },
  {
    name: "signin-page-parens",
    run: () => mcpSignInPageDecision({ url: "https://example.com/a(b)" }),
    native: () =>
      signInPageDecisionNative({
        present: true,
        href: "https://example.com/a(b)",
        protocol: "https:",
        hostname: "example.com",
        hasUsername: false,
        hasPassword: false,
        origin: "https://example.com",
        pathname: "/a(b)",
      }),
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
  throw new Error(`${report.failed} mcp-sign-in-page-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
