import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  codexHomeDirectoryNative,
  copilotHomeDirectoryNative,
  cursorDataHomeNative,
  devinDataDirectoryNative,
  mistralHomeDirectoryNative,
  openCodeDataDirectoryNative,
  piAgentDirectoryNative,
} from "../src/backend/home-directories-native";
import {
  codexHomeDirectory,
  copilotHomeDirectory,
  cursorDataHome,
  devinDataDirectory,
  mistralHomeDirectory,
  openCodeDataDirectory,
  piAgentDirectory,
} from "../src/backend/process-confinement";

const outDir = join(import.meta.dir, "..", ".openbot-build", "home-directories-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Getter {
  readonly name: string;
  readonly envKey: string;
  readonly wired: (env: NodeJS.ProcessEnv, home: string) => string;
  readonly native: (envValue: string | null, home: string) => string | undefined;
}

const getters: Getter[] = [
  {
    name: "codex",
    envKey: "CODEX_HOME",
    wired: (env, home) => codexHomeDirectory(env, home),
    native: codexHomeDirectoryNative,
  },
  {
    name: "copilot",
    envKey: "COPILOT_HOME",
    wired: (env, home) => copilotHomeDirectory(env, home),
    native: copilotHomeDirectoryNative,
  },
  {
    name: "cursor",
    envKey: "CURSOR_DATA_DIR",
    wired: (env, home) => cursorDataHome(env, home),
    native: cursorDataHomeNative,
  },
  {
    name: "mistral",
    envKey: "VIBE_HOME",
    wired: (env, home) => mistralHomeDirectory(env, home),
    native: mistralHomeDirectoryNative,
  },
  {
    name: "pi",
    envKey: "PI_CODING_AGENT_DIR",
    wired: (env, home) => piAgentDirectory(env, home),
    native: piAgentDirectoryNative,
  },
  {
    name: "devin",
    envKey: "XDG_DATA_HOME",
    wired: (env, home) => devinDataDirectory(env, home),
    native: devinDataDirectoryNative,
  },
  {
    name: "opencode",
    envKey: "XDG_DATA_HOME",
    wired: (env, home) => openCodeDataDirectory(env, home),
    native: openCodeDataDirectoryNative,
  },
];

interface Case {
  readonly name: string;
  readonly envValue: string | undefined;
  readonly home: string;
}

const cases: Case[] = [
  { name: "no-env", envValue: undefined, home: "/home/user" },
  { name: "env-trimmed", envValue: "  /custom/dir  ", home: "/home/user" },
  { name: "env-empty", envValue: "", home: "/home/user" },
  { name: "env-blank", envValue: "   ", home: "/home/user" },
  { name: "home-trailing-slash", envValue: undefined, home: "/home/user/" },
  { name: "home-root", envValue: undefined, home: "/" },
  { name: "home-empty", envValue: undefined, home: "" },
];
const results: CaseResult[] = [];
for (const getter of getters) {
  for (const entry of cases) {
    const env: NodeJS.ProcessEnv = entry.envValue === undefined ? {} : { [getter.envKey]: entry.envValue };
    process.env.OPENBOT_HOME_DIRECTORIES_DISABLED = "1";
    const expected = getter.wired(env, entry.home);
    delete process.env.OPENBOT_HOME_DIRECTORIES_DISABLED;
    const native = getter.native(entry.envValue ?? null, entry.home);
    const wired = getter.wired(env, entry.home);
    process.env.OPENBOT_HOME_DIRECTORIES_DISABLED = "1";
    const fallback = getter.wired(env, entry.home);
    delete process.env.OPENBOT_HOME_DIRECTORIES_DISABLED;
    const pass = wired === expected && fallback === expected && native === expected;
    results.push({ name: `${getter.name}-${entry.name}`, pass, nativeUsed: native !== undefined });
  }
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
  throw new Error(`${report.failed} home directories case(s) differ. See ${join(outDir, "report.json")}`);
}
