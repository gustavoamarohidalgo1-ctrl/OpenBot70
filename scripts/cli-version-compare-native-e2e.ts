import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chooseInstalledDecision, compareReleases, isVersion, olderVersion } from "../src/backend/cli";
import {
  chooseInstalledNative,
  compareReleasesNative,
  isVersionNative,
  olderVersionNative,
} from "../src/backend/cli-version-compare-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "cli-version-compare-native-e2e");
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
  process.env.OPENBOT_CLI_VERSION_COMPARE_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_CLI_VERSION_COMPARE_DISABLED;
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
    name: "compare-numeric",
    run: () => compareReleases("1.2.3", "1.10.0"),
    native: () => compareReleasesNative("1.2.3", "1.10.0"),
  },
  {
    name: "compare-equal",
    run: () => compareReleases("2.0.0", "2.0.0"),
    native: () => compareReleasesNative("2.0.0", "2.0.0"),
  },
  {
    name: "compare-hash-suffix",
    run: () => compareReleases("1.0.0-abcdef1", "1.0.0"),
    native: () => compareReleasesNative("1.0.0-abcdef1", "1.0.0"),
  },
  {
    name: "is-version-plain",
    run: () => isVersion("1.2.3"),
    native: () => isVersionNative("1.2.3"),
  },
  {
    name: "is-version-hash",
    run: () => isVersion("1.2.3-abcdef1"),
    native: () => isVersionNative("1.2.3-abcdef1"),
  },
  {
    name: "is-version-date-hash",
    run: () => isVersion("1.2.3-2024-01-15-abcdef1"),
    native: () => isVersionNative("1.2.3-2024-01-15-abcdef1"),
  },
  {
    name: "is-version-bad",
    run: () => isVersion("1.2"),
    native: () => isVersionNative("1.2"),
  },
  {
    name: "older-true",
    run: () => olderVersion("1.2.3", "1.10.0"),
    native: () => olderVersionNative("1.2.3", "1.10.0"),
  },
  {
    name: "older-invalid",
    run: () => olderVersion("v1", "1.0.0"),
    native: () => olderVersionNative("v1", "1.0.0"),
  },
  {
    name: "choose-installed-newer",
    run: () =>
      chooseInstalledDecision({
        resolvedSource: "managed",
        resolvedVersion: "1.0.0",
        installedSource: "system",
        installedVersion: "2.0.0",
        installedIncomplete: false,
        preferInstalled: true,
        installedChosen: false,
      }),
    native: () =>
      chooseInstalledNative({
        resolvedSource: "managed",
        resolvedVersion: "1.0.0",
        installedSource: "system",
        installedVersion: "2.0.0",
        installedIncomplete: false,
        preferInstalled: true,
        installedChosen: false,
      }),
  },
  {
    name: "choose-resolved-older-installed",
    run: () =>
      chooseInstalledDecision({
        resolvedSource: "managed",
        resolvedVersion: "2.0.0",
        installedSource: "system",
        installedVersion: "1.0.0",
        installedIncomplete: false,
        preferInstalled: true,
        installedChosen: false,
      }),
    native: () =>
      chooseInstalledNative({
        resolvedSource: "managed",
        resolvedVersion: "2.0.0",
        installedSource: "system",
        installedVersion: "1.0.0",
        installedIncomplete: false,
        preferInstalled: true,
        installedChosen: false,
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
  throw new Error(`${report.failed} cli-version-compare-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
