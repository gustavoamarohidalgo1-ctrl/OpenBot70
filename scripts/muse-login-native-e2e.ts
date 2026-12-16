import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { accountDecision, isHttpsUrl, stripMetaApiKeyEntries } from "../src/backend/agent/muse-login";
import {
  accountDecisionNative,
  isHttpsDecisionNative,
  loginOutcomeGrantedNative,
  stripMetaApiKeyEntriesNative,
} from "../src/backend/agent/muse-login-native";

function loginOutcomeGranted(outcome: string): boolean {
  return loginOutcomeGrantedNative(outcome) ?? outcome === "granted";
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "muse-login-native-e2e");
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
  process.env.OPENBOT_MUSE_LOGIN_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_MUSE_LOGIN_DISABLED;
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
    name: "strip-meta",
    run: () =>
      stripMetaApiKeyEntries([
        ["PATH", "/bin"],
        ["meta_api_key", "secret"],
        ["META_API_KEY", "secret2"],
        ["HOME", "/home"],
      ]),
    native: () =>
      stripMetaApiKeyEntriesNative([
        ["PATH", "/bin"],
        ["meta_api_key", "secret"],
        ["META_API_KEY", "secret2"],
        ["HOME", "/home"],
      ]),
  },
  {
    name: "https-valid",
    run: () => isHttpsUrl("https://example.com"),
    native: () => isHttpsDecisionNative(true, "https:"),
  },
  {
    name: "https-http",
    run: () => isHttpsUrl("http://example.com"),
    native: () => isHttpsDecisionNative(true, "http:"),
  },
  {
    name: "https-garbage",
    run: () => isHttpsUrl("not a url"),
    native: () => isHttpsDecisionNative(false, null),
  },
  {
    name: "account-logged-in",
    run: () => accountDecision("accountLogin", true, "a@b.c"),
    native: () => accountDecisionNative("accountLogin", true, "a@b.c"),
  },
  {
    name: "account-logged-out-cred",
    run: () => accountDecision("loggedOut", true, "a@b.c"),
    native: () => accountDecisionNative("loggedOut", true, "a@b.c"),
  },
  {
    name: "account-logged-out-free",
    run: () => accountDecision("loggedOut", false, null),
    native: () => accountDecisionNative("loggedOut", false, null),
  },
  {
    name: "outcome-granted",
    run: () => loginOutcomeGranted("granted"),
    native: () => loginOutcomeGrantedNative("granted"),
  },
  {
    name: "outcome-denied",
    run: () => loginOutcomeGranted("denied"),
    native: () => loginOutcomeGrantedNative("denied"),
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
  throw new Error(`${report.failed} muse-login-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
