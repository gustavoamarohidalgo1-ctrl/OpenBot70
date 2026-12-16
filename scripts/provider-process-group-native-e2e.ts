import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { processGroupEnabled, shouldTrackGroup } from "../src/backend/provider-process-group";
import { processGroupEnabledNative, shouldTrackGroupNative } from "../src/backend/provider-process-group-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-process-group-native-e2e");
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
  process.env.OPENBOT_PROVIDER_PROCESS_GROUP_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_PROVIDER_PROCESS_GROUP_DISABLED;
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
    name: "enabled-darwin",
    run: () => processGroupEnabled("darwin"),
    native: () => processGroupEnabledNative("darwin"),
  },
  {
    name: "enabled-win32",
    run: () => processGroupEnabled("win32"),
    native: () => processGroupEnabledNative("win32"),
  },
  {
    name: "track-both",
    run: () => shouldTrackGroup(true, true),
    native: () => shouldTrackGroupNative(true, true),
  },
  {
    name: "track-no-pid",
    run: () => shouldTrackGroup(true, false),
    native: () => shouldTrackGroupNative(true, false),
  },
  {
    name: "track-disabled",
    run: () => shouldTrackGroup(false, true),
    native: () => shouldTrackGroupNative(false, true),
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
  throw new Error(`${report.failed} provider-process-group case(s) differ. See ${join(outDir, "report.json")}`);
}
