import { deepStrictEqual } from "node:assert";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import {
  credentialManagerTarget,
  credentialPartCountValid,
  credentialPartsAssembly,
  customConfigSuffix,
  hasAuthOverride,
  hasCustomConfigDir,
  keychainServiceName,
  parseStoredSettings,
  settingsBasePath,
  settingsHasSignIn,
  settingsTextChoice,
} from "../src/backend/claude-stored-sign-in";
import {
  operations as claudeStoredSignInOps,
  hasAuthOverrideNative,
  hasCustomConfigDirNative,
  settingsHasSignInNative,
} from "../src/backend/claude-stored-sign-in-native";

function isCredentialManagerFlag(value: unknown): boolean {
  return claudeStoredSignInOps.isCredentialManagerFlagNative(value) ?? value === true;
}

function keychainAccount(environment: NodeJS.ProcessEnv): string {
  let username: string | null = null;
  try {
    username = userInfo().username;
  } catch {}
  const native = claudeStoredSignInOps.keychainAccountNative(environment.USER ?? null, username);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-stored-sign-in-native-e2e");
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
  process.env.OPENBOT_CLAUDE_STORED_SIGN_IN_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_CLAUDE_STORED_SIGN_IN_DISABLED;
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
    name: "account-env",
    run: () => keychainAccount({ USER: "alice_1", HOME: "/x" }),
    native: () => claudeStoredSignInOps.keychainAccountNative("alice_1", "bob"),
  },
  {
    name: "account-system",
    run: () => keychainAccount({}),
    native: () => claudeStoredSignInOps.keychainAccountNative(null, userInfo().username),
  },
  {
    name: "account-invalid-chars",
    run: () => keychainAccount({ USER: "a b/c" }),
    native: () => claudeStoredSignInOps.keychainAccountNative("a b/c", "bob"),
  },
  {
    name: "account-empty-env",
    run: () => keychainAccount({ USER: "" }),
    native: () => claudeStoredSignInOps.keychainAccountNative("", userInfo().username),
  },
  {
    name: "override-true",
    run: () => hasAuthOverride({ ANTHROPIC_API_KEY: "k" }),
    native: () => hasAuthOverrideNative({ ANTHROPIC_API_KEY: "k" }),
  },
  {
    name: "override-empty",
    run: () => hasAuthOverride({ ANTHROPIC_API_KEY: "" }),
    native: () => hasAuthOverrideNative({ ANTHROPIC_API_KEY: "" }),
  },
  {
    name: "override-other",
    run: () => hasAuthOverride({ OTHER: "x" }),
    native: () => hasAuthOverrideNative({ OTHER: "x" }),
  },
  {
    name: "override-truthy-string",
    run: () => hasAuthOverride({ USE_LOCAL_OAUTH: "1" }),
    native: () => hasAuthOverrideNative({ USE_LOCAL_OAUTH: "1" }),
  },
  {
    name: "parts-joined",
    run: () => credentialPartsAssembly(["ab", "cd"], 4),
    native: () => claudeStoredSignInOps.credentialPartsNative(["ab", "cd"], 4),
  },
  {
    name: "parts-null",
    run: () => credentialPartsAssembly(["ab", null], 4),
    native: () => claudeStoredSignInOps.credentialPartsNative(["ab", null], 4),
  },
  {
    name: "parts-length-mismatch",
    run: () => credentialPartsAssembly(["ab"], 9),
    native: () => claudeStoredSignInOps.credentialPartsNative(["ab"], 9),
  },
  {
    name: "settings-helper",
    run: () => settingsHasSignIn("helper", []),
    native: () => settingsHasSignInNative("helper", []),
  },
  {
    name: "settings-override",
    run: () => settingsHasSignIn("", [{ name: "CLAUDE_CODE_USE_BEDROCK", present: true }]),
    native: () => settingsHasSignInNative("", [{ name: "CLAUDE_CODE_USE_BEDROCK", present: true }]),
  },
  {
    name: "settings-none",
    run: () => settingsHasSignIn(null, [{ name: "HOME", present: true }]),
    native: () => settingsHasSignInNative(null, [{ name: "HOME", present: true }]),
  },
  {
    name: "stored-full",
    run: () =>
      parseStoredSettings(
        JSON.stringify({
          oauthAccount: { emailAddress: "a@b.c", organizationUuid: "org-1", organizationName: "Org" },
        }),
      ),
    native: () =>
      claudeStoredSignInOps.parseStoredSettingsNative(
        JSON.stringify({
          oauthAccount: { emailAddress: "a@b.c", organizationUuid: "org-1", organizationName: "Org" },
        }),
      ),
  },
  {
    name: "stored-credman",
    run: () =>
      parseStoredSettings(
        JSON.stringify({
          oauthAccount: { emailAddress: "a@b.c" },
          cachedGrowthBookFeatures: { tengu_windows_credman: true },
        }),
      ),
    native: () =>
      claudeStoredSignInOps.parseStoredSettingsNative(
        JSON.stringify({
          oauthAccount: { emailAddress: "a@b.c" },
          cachedGrowthBookFeatures: { tengu_windows_credman: true },
        }),
      ),
  },
  {
    name: "stored-wrong-type",
    run: () => parseStoredSettings(JSON.stringify({ oauthAccount: { emailAddress: 42 } })),
    native: () =>
      claudeStoredSignInOps.parseStoredSettingsNative(JSON.stringify({ oauthAccount: { emailAddress: 42 } })),
  },
  {
    name: "stored-invalid-json",
    run: () => parseStoredSettings("{nope"),
    native: () => claudeStoredSignInOps.parseStoredSettingsNative("{nope"),
  },
  {
    name: "stored-missing",
    run: () => parseStoredSettings(null),
    native: () => claudeStoredSignInOps.parseStoredSettingsNative(null),
  },
  {
    name: "credman-target",
    run: () => credentialManagerTarget("Claude Code-credentials"),
    native: () => claudeStoredSignInOps.credentialManagerTargetNative("Claude Code-credentials"),
  },
  {
    name: "credman-target-suffixed",
    run: () => credentialManagerTarget("Claude Code-credentials-abc123"),
    native: () => claudeStoredSignInOps.credentialManagerTargetNative("Claude Code-credentials-abc123"),
  },
  {
    name: "service-name-plain",
    run: () => keychainServiceName(null),
    native: () => claudeStoredSignInOps.keychainServiceNameNative(null),
  },
  {
    name: "service-name-suffixed",
    run: () => keychainServiceName("-abc12345"),
    native: () => claudeStoredSignInOps.keychainServiceNameNative("-abc12345"),
  },
  {
    name: "choice-legacy",
    run: () => settingsTextChoice("legacy-text", "fallback-text"),
    native: () => claudeStoredSignInOps.settingsTextChoiceNative("legacy-text", "fallback-text"),
  },
  {
    name: "choice-empty-legacy",
    run: () => settingsTextChoice("", "fallback-text"),
    native: () => claudeStoredSignInOps.settingsTextChoiceNative("", "fallback-text"),
  },
  {
    name: "choice-missing",
    run: () => settingsTextChoice(null, null),
    native: () => claudeStoredSignInOps.settingsTextChoiceNative(null, null),
  },
  {
    name: "suffix-custom",
    run: () => customConfigSuffix("/cfg", true),
    native: () =>
      claudeStoredSignInOps.customConfigSuffixNative(
        true,
        createHash("sha256").update("/cfg").digest("hex").slice(0, 8),
      ),
  },
  {
    name: "suffix-plain",
    run: () => customConfigSuffix("/cfg", false),
    native: () => claudeStoredSignInOps.customConfigSuffixNative(false, null),
  },
  {
    name: "part-count-valid",
    run: () => credentialPartCountValid(256),
    native: () => claudeStoredSignInOps.credentialPartCountValidNative(256),
  },
  {
    name: "part-count-zero",
    run: () => credentialPartCountValid(0),
    native: () => claudeStoredSignInOps.credentialPartCountValidNative(0),
  },
  {
    name: "part-count-over",
    run: () => credentialPartCountValid(257),
    native: () => claudeStoredSignInOps.credentialPartCountValidNative(257),
  },
  {
    name: "custom-dir-present",
    run: () => hasCustomConfigDir({ CLAUDE_CONFIG_DIR: "/cfg" }),
    native: () => hasCustomConfigDirNative({ CLAUDE_CONFIG_DIR: "/cfg" }),
  },
  {
    name: "custom-dir-absent",
    run: () => hasCustomConfigDir({}),
    native: () => hasCustomConfigDirNative({}),
  },
  {
    name: "credman-flag-true",
    run: () => isCredentialManagerFlag(true),
    native: () => claudeStoredSignInOps.isCredentialManagerFlagNative(true),
  },
  {
    name: "credman-flag-string",
    run: () => isCredentialManagerFlag("true"),
    native: () => claudeStoredSignInOps.isCredentialManagerFlagNative("true"),
  },
  {
    name: "base-custom",
    run: () => settingsBasePath("/cfg", "/home/u"),
    native: () => claudeStoredSignInOps.settingsBasePathNative("/cfg", "/home/u"),
  },
  {
    name: "base-home",
    run: () => settingsBasePath(null, "/home/u"),
    native: () => claudeStoredSignInOps.settingsBasePathNative(null, "/home/u"),
  },
  {
    name: "base-empty-custom",
    run: () => settingsBasePath("", "/home/u"),
    native: () => claudeStoredSignInOps.settingsBasePathNative("", "/home/u"),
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
    `${report.failed} claude-stored-sign-in-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
