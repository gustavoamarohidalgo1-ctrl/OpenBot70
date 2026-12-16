import { mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, isAbsolute, join, posix, resolve, win32 } from "node:path";
import {
  antigravityHasUsageCommand,
  antigravityReportsUsage,
  antigravityTakesStateFolders,
  claudeTakesPromptSnapshotFlag,
  cliSpawnTarget,
  codexTakesDynamicSubagentTools,
  codexTakesMcpToolListChanged,
  configuredCliPath,
  isWindowsRunnable,
  NATIVE_VERSION_PARSERS,
  parseBunVersion,
  parseClaudeVersion,
  parseClineVersion,
  parseCodexVersion,
  parseCursorManifestVersion,
  parseGrokVersion,
  parseKimiVersion,
  parseOpencodeVersion,
  windowsPathExtensions,
} from "../src/backend/cli";
import { operations as cliShapesOps, configuredCliPathNative } from "../src/backend/cli-shapes-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "cli-shapes-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function attempt(run: () => unknown): string {
  try {
    return JSON.stringify(run()) ?? "undefined";
  } catch (error) {
    return `threw:${error instanceof Error ? error.name : String(error)}`;
  }
}

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_CLI_SHAPES_DISABLED = "1";
  const expected = attempt(run);
  delete process.env.OPENBOT_CLI_SHAPES_DISABLED;
  const native = attempt(run);
  process.env.OPENBOT_CLI_SHAPES_DISABLED = "1";
  const fallback = attempt(run);
  delete process.env.OPENBOT_CLI_SHAPES_DISABLED;
  const pass = expected === native && expected === fallback;
  results.push({ name, pass });
}

const codexCases: readonly string[] = [
  "codex-cli 0.162.0",
  "codex-cli v0.162.0",
  "0.156.0",
  "codex-cli 1.2",
  "garbage 2.3.4-alpha",
  "CODEX-CLI\t1.0.0",
  "x1.2.3.4",
  "v1.2.3",
  "",
  "01.002.0003",
  "codex-cli1.2.3",
];
for (const [index, output] of codexCases.entries()) {
  compare(`codex-version-${index}`, () => parseCodexVersion(output));
}

const claudeCases: readonly string[] = [
  "2.1.263 (Claude Code)",
  "prefix 10.20.30 suffix",
  "v2.1.263",
  "2.1",
  "",
  "1.2.3.4",
];
for (const [index, output] of claudeCases.entries()) {
  compare(`claude-version-${index}`, () => parseClaudeVersion(output));
}

const grokCases: readonly string[] = [
  "grok-cli v1.0.5",
  "grok 2.0.0",
  "v3.4.5",
  "9.9.9",
  "grok-cli v1.2",
  "GROK-CLI 4.5.6",
];
for (const [index, output] of grokCases.entries()) {
  compare(`grok-version-${index}`, () => parseGrokVersion(output));
}

const opencodeCases: readonly string[] = [
  "opencode 1.2.3",
  "1.2.3-beta.1",
  "v1.2.3+build.5",
  "opencode v1.2.3",
  " opencode 1.2.3 ",
  "opencode 1.2.3 extra",
  "x opencode 1.2.3",
  "opencode1.2.3",
  "OPENCODE V2.0.0",
  "1.2.3-",
];
for (const [index, output] of opencodeCases.entries()) {
  compare(`opencode-version-${index}`, () => parseOpencodeVersion(output));
}

const clineCases: readonly string[] = ["cline 3.0.68", "v3.0.68-rc.1", "cline2.0.0", "cline 3.0.68 extra"];
for (const [index, output] of clineCases.entries()) {
  compare(`cline-version-${index}`, () => parseClineVersion(output));
}

const kimiCases: readonly string[] = [
  "kimi version 1.52.0",
  "kimi, version v1.52.0",
  "1.52.0.1",
  "kimi version 1.52.0-beta.2",
  "kimi 1.52.0",
  "KIMI, VERSION 2.0.0",
  "1.52.0+build",
];
for (const [index, output] of kimiCases.entries()) {
  compare(`kimi-version-${index}`, () => parseKimiVersion(output));
}

const bunCases: readonly string[] = ["1.21.0", "v1.21.0", "V1.21.0", "bun 1.21.0", " 1.21.0 ", "1.21.0-nightly.1"];
for (const [index, output] of bunCases.entries()) {
  compare(`bun-version-${index}`, () => parseBunVersion(output));
}

const gateCases: ReadonlyArray<{ readonly version: string }> = [
  { version: "2.1.263" },
  { version: "2.1.262" },
  { version: "2.1" },
  { version: "0.162.0" },
  { version: "0.161.9" },
  { version: "0.164.0" },
  { version: "1.5.3" },
  { version: "1.5.16" },
  { version: "1.5.22" },
  { version: "3.0.0" },
];
for (const [index, entry] of gateCases.entries()) {
  compare(`claude-gate-${index}`, () => claudeTakesPromptSnapshotFlag(entry.version));
  compare(`codex-dynamic-gate-${index}`, () => codexTakesDynamicSubagentTools(entry.version));
  compare(`codex-mcp-gate-${index}`, () => codexTakesMcpToolListChanged(entry.version));
  compare(`antigravity-folders-gate-${index}`, () => antigravityTakesStateFolders(entry.version));
  compare(`antigravity-usage-gate-${index}`, () => antigravityReportsUsage(entry.version));
  compare(`antigravity-command-gate-${index}`, () => antigravityHasUsageCommand(entry.version));
}

const savedCodexPath = process.env.OPENBOT_CODEX_PATH;
const configuredCases: ReadonlyArray<{ readonly value: string | undefined }> = [
  { value: "  /opt/codex/bin  " },
  { value: "" },
  { value: "   " },
  { value: undefined },
  { value: "/opt/codex" },
];
for (const [index, entry] of configuredCases.entries()) {
  compare(`configured-path-${index}`, () => {
    if (entry.value === undefined) {
      delete process.env.OPENBOT_CODEX_PATH;
    } else {
      process.env.OPENBOT_CODEX_PATH = entry.value;
    }
    return configuredCliPath("codex");
  });
}
if (savedCodexPath === undefined) {
  delete process.env.OPENBOT_CODEX_PATH;
} else {
  process.env.OPENBOT_CODEX_PATH = savedCodexPath;
}

compare("spawn-plain", () => cliSpawnTarget("/usr/bin/x", ["a b"], "win32"));
compare("spawn-cmd", () => cliSpawnTarget("C:\\tools\\x.cmd", ["a b", "100%", "plain"], "win32"));
compare("spawn-bat", () => cliSpawnTarget("x.bat", ["a\\b c", 'say "hi"', "%PATH%", ""], "win32"));

function windowsOracle(input: {
  readonly command: string;
  readonly home: string;
  readonly appData: string | null;
  readonly localAppData: string | null;
  readonly hermesRoot: string | null;
}): string[] {
  const command = input.command;
  const paths: string[] = [];
  const appData = input.appData ?? undefined;
  const localAppData = input.localAppData ?? undefined;
  if (command === "codex" && localAppData) {
    paths.push(win32.join(localAppData, "Programs", "OpenAI", "Codex", "bin", "codex.exe"));
  }
  if (command === "claude" && localAppData) {
    paths.push(win32.join(localAppData, "Microsoft", "WinGet", "Links", "claude.exe"));
  }
  if (command === "cursor-agent" && localAppData) {
    paths.push(win32.join(localAppData, "cursor-agent", "cursor-agent.cmd"));
  }
  if (command === "grok") {
    paths.push(win32.join(input.home, ".grok", "bin", "grok.exe"));
    if (localAppData) paths.push(win32.join(localAppData, "Microsoft", "WinGet", "Links", "grok.exe"));
  }
  if (command === "opencode") {
    paths.push(win32.join(input.home, ".opencode", "bin", "opencode.exe"));
    if (localAppData) paths.push(win32.join(localAppData, "Microsoft", "WinGet", "Links", "opencode.exe"));
  }
  if (command === "kimi") paths.push(win32.join(input.home, ".kimi-code", "bin", "kimi.exe"));
  if (command === "hermes") {
    const hermesRoots = [
      ...(input.hermesRoot ? [input.hermesRoot] : []),
      ...(localAppData ? [win32.join(localAppData, "hermes")] : []),
    ];
    for (const hermesRoot of hermesRoots) {
      paths.push(win32.join(hermesRoot, "bin", "hermes.exe"), win32.join(hermesRoot, "bin", "hermes.cmd"));
    }
  }
  if (appData) paths.push(win32.join(appData, "npm", `${command}.cmd`));
  paths.push(
    win32.join(input.home, ".local", "bin", `${command}.exe`),
    win32.join(input.home, ".bun", "bin", `${command}.exe`),
    win32.join(input.home, ".bun", "bin", `${command}.cmd`),
  );
  if (localAppData) {
    paths.push(win32.join(localAppData, "pnpm", `${command}.exe`), win32.join(localAppData, "pnpm", `${command}.cmd`));
  }
  return paths;
}

const windowsCases: Array<{
  readonly command: string;
  readonly home: string;
  readonly appData: string | null;
  readonly localAppData: string | null;
  readonly hermesRoot: string | null;
}> = [
  { command: "codex", home: "C:\\Users\\dev", appData: null, localAppData: null, hermesRoot: null },
  {
    command: "codex",
    home: "C:\\Users\\dev",
    appData: "C:\\Users\\dev\\AppData\\Roaming",
    localAppData: "C:\\Users\\dev\\AppData\\Local",
    hermesRoot: null,
  },
  {
    command: "claude",
    home: "C:\\Users\\dev",
    appData: null,
    localAppData: "C:\\Users\\dev\\AppData\\Local",
    hermesRoot: null,
  },
  {
    command: "cursor-agent",
    home: "C:\\Users\\dev",
    appData: null,
    localAppData: "C:\\Users\\dev\\AppData\\Local",
    hermesRoot: null,
  },
  {
    command: "grok",
    home: "C:\\Users\\dev\\",
    appData: null,
    localAppData: "C:\\Users\\dev\\AppData\\Local",
    hermesRoot: null,
  },
  { command: "opencode", home: "C:/Users/dev", appData: null, localAppData: null, hermesRoot: null },
  { command: "kimi", home: "C:\\Users\\dev", appData: null, localAppData: null, hermesRoot: null },
  {
    command: "hermes",
    home: "C:\\Users\\dev",
    appData: null,
    localAppData: "C:\\Users\\dev\\AppData\\Local",
    hermesRoot: "D:\\tools\\hermes",
  },
  { command: "hermes", home: "C:\\Users\\dev", appData: null, localAppData: null, hermesRoot: null },
  {
    command: "windsurf",
    home: "C:\\Users\\dev",
    appData: "C:\\Users\\dev\\AppData\\Roaming",
    localAppData: "C:\\Users\\dev\\AppData\\Local",
    hermesRoot: null,
  },
  { command: "grok", home: "\\\\server\\share\\dev", appData: null, localAppData: null, hermesRoot: null },
  { command: "codex", home: "C:\\Users\\dev\\..", appData: null, localAppData: null, hermesRoot: null },
  { command: "codex", home: "", appData: null, localAppData: null, hermesRoot: null },
  { command: "claude", home: "C:\\", appData: null, localAppData: null, hermesRoot: null },
];
delete process.env.OPENBOT_CLI_SHAPES_DISABLED;
for (const [index, entry] of windowsCases.entries()) {
  const native = cliShapesOps.windowsFallbackPathsNative(entry);
  results.push({
    name: `windows-fallback-${index}`,
    pass: native !== undefined && JSON.stringify(native) === JSON.stringify(windowsOracle(entry)),
  });
}

function posixOracle(command: string, home: string, darwin: boolean): string[] {
  const paths = [posix.join(home, ".local", "bin", command)];
  if (command === "claude") paths.push(posix.join(home, ".claude", "local", "claude"));
  if (command === "opencode") paths.push(posix.join(home, ".opencode", "bin", "opencode"));
  if (command === "grok") paths.push(posix.join(home, ".grok", "bin", "grok"));
  if (command === "kimi") paths.push(posix.join(home, ".kimi-code", "bin", "kimi"));
  paths.push(
    posix.join(home, ".npm-global", "bin", command),
    posix.join(home, ".volta", "bin", command),
    posix.join(home, ".bun", "bin", command),
    darwin ? posix.join(home, "Library", "pnpm", command) : posix.join(home, ".local", "share", "pnpm", command),
    `/opt/homebrew/bin/${command}`,
    `/usr/local/bin/${command}`,
    `/usr/bin/${command}`,
  );
  return paths;
}

const posixCases: Array<{ readonly command: string; readonly home: string; readonly darwin: boolean }> = [
  { command: "codex", home: "/Users/dev", darwin: true },
  { command: "claude", home: "/Users/dev", darwin: false },
  { command: "opencode", home: "/Users/dev", darwin: true },
  { command: "grok", home: "/Users/dev", darwin: false },
  { command: "kimi", home: "/Users/dev", darwin: true },
  { command: "vibe-acp", home: "/home/dev", darwin: false },
  { command: "codex", home: "/", darwin: true },
  { command: "claude", home: "", darwin: false },
  { command: "opencode", home: "relative/home", darwin: true },
  { command: "kimi", home: "/a/b/../c", darwin: false },
  { command: "grok", home: "/Users/dev/", darwin: true },
];
for (const [index, entry] of posixCases.entries()) {
  const native = cliShapesOps.posixFallbackPathsNative(entry.command, entry.home, entry.darwin);
  results.push({
    name: `posix-fallback-${index}`,
    pass:
      native !== undefined &&
      JSON.stringify(native) === JSON.stringify(posixOracle(entry.command, entry.home, entry.darwin)),
  });
}

function batchOracle(argument: string): string {
  if (/^[\w\-.,/:=@+\\]+$/.test(argument)) return argument;
  let quoted = '"';
  let backslashes = 0;
  for (const character of argument) {
    if (character === "\\") {
      backslashes += 1;
    } else {
      if (character === '"') quoted += `${"\\".repeat(backslashes)}"`;
      backslashes = 0;
    }
    quoted += character === "%" ? "%%cd:~,%" : character;
  }
  return `${quoted}${"\\".repeat(backslashes)}"`;
}

const batchCases: readonly string[] = [
  "simple",
  "a/b\\c:d=e@f+g,h.i_j-k",
  "with space",
  'quote"in',
  "back\\slash space",
  "trailing\\",
  "%PATH%",
  "100%",
  "",
  'a\\\\"b',
  "\\\\server\\share x",
];
for (const [index, argument] of batchCases.entries()) {
  const native = cliShapesOps.batchArgumentNative(argument);
  results.push({
    name: `batch-argument-${index}`,
    pass: native !== undefined && native === batchOracle(argument),
  });
}

function minimumOracle(version: string, minimum: readonly number[]): boolean {
  const parts = version.split(".").map(Number);
  for (const [index, required] of minimum.entries()) {
    const part = parts[index] ?? Number.NaN;
    if (part > required) return true;
    if (part < required) return false;
  }
  return true;
}

const minimumCases: Array<{ readonly version: string; readonly minimum: readonly number[] }> = [
  { version: "2.1.263", minimum: [2, 1, 263] },
  { version: "2.1", minimum: [2, 1, 263] },
  { version: "1.2.3.4", minimum: [1, 2] },
  { version: "abc", minimum: [1] },
  { version: "", minimum: [] },
  { version: "0.162.0", minimum: [0, 162, 0] },
  { version: " 2 .3", minimum: [2, 3] },
  { version: "1e2.0", minimum: [100, 0] },
];
for (const [index, entry] of minimumCases.entries()) {
  const native = cliShapesOps.minimumVersionNative(entry.version, entry.minimum);
  results.push({
    name: `minimum-version-${index}`,
    pass: native !== undefined && native === minimumOracle(entry.version, entry.minimum),
  });
}

process.env.OPENBOT_CLI_SHAPES_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass:
    cliShapesOps.parseVersionNative("codex", "codex-cli 1.2.3") === undefined &&
    cliShapesOps.minimumVersionNative("2.1.263", [2, 1, 263]) === undefined &&
    cliShapesOps.batchArgumentNative("x") === undefined &&
    cliShapesOps.windowsFallbackPathsNative({
      command: "codex",
      home: "C:\\Users\\dev",
      appData: null,
      localAppData: null,
      hermesRoot: null,
    }) === undefined,
});
delete process.env.OPENBOT_CLI_SHAPES_DISABLED;
results.push({
  name: "direct-kimi-dotted",
  pass: cliShapesOps.parseVersionNative("kimi", "1.52.0.1") === "1.52.0",
});
results.push({
  name: "direct-bun-uppercase-rejected",
  pass: cliShapesOps.parseVersionNative("bun", "V1.21.0") === null,
});
process.env.OPENBOT_CODEX_PATH = "  /opt/direct  ";
results.push({
  name: "direct-configured-path",
  pass: configuredCliPathNative("codex") === "/opt/direct",
});
if (savedCodexPath === undefined) {
  delete process.env.OPENBOT_CODEX_PATH;
} else {
  process.env.OPENBOT_CODEX_PATH = savedCodexPath;
}

const antigravityCases: readonly string[] = [
  "1.2.3",
  " 1.2.3 ",
  "v1.2.3",
  "01.2.3",
  "1.2.3.4",
  "",
  "1.2.3-beta",
  "1.2",
  "10.20.30",
];
for (const [index, output] of antigravityCases.entries()) {
  compare(`antigravity-version-${index}`, () => NATIVE_VERSION_PARSERS.antigravity(output));
}

const piCases: readonly string[] = [
  "pi 1.2.3",
  "1.2.3",
  "v1.2.3",
  "x 1.2.3-beta.1 y",
  "1.2.3.4",
  "a1.2.3",
  "pi v1.2.3+",
  "pi 1.2.3, next",
  " 2.0.0 ",
  "tool 3.4.5+b.2 done",
  "1.2.3-",
];
for (const [index, output] of piCases.entries()) {
  compare(`pi-version-${index}`, () => NATIVE_VERSION_PARSERS.pi(output));
}

const museCases: readonly string[] = [
  "1.2.3-R4",
  "1.2.3-R4.5",
  "x1.2.3",
  "v1.2.3",
  "release 1.2.3-R4.5.6",
  "(1.2.3)",
  "1.2.3-Rx",
  "9.9.9",
  "1.2.3-R4x",
  " 2.0.0-R10 ",
];
for (const [index, output] of museCases.entries()) {
  compare(`muse-version-${index}`, () => NATIVE_VERSION_PARSERS.muse(output));
}

const devinCases: readonly string[] = [
  "devin 1.2.3",
  "DEVIN\tv1.2.3",
  "devin 1.2.3-beta",
  "xdevin 1.2.3",
  "devin\n1.2.3",
  "devin1.2.3",
  "9.9.9",
];
for (const [index, output] of devinCases.entries()) {
  compare(`devin-version-${index}`, () => NATIVE_VERSION_PARSERS.devin(output));
}

const copilotCases: readonly string[] = [
  "Copilot CLI 1.2.3",
  "copilot cli v2.0.0",
  "Copilot  CLI 1.2.3",
  "Copilot CLI1.2.3",
  "1.2.3",
];
for (const [index, output] of copilotCases.entries()) {
  compare(`copilot-version-${index}`, () => NATIVE_VERSION_PARSERS.copilot(output));
}

const mistralCases: readonly string[] = ["vibe-acp 0.1.0", "VIBE-ACP v0.1.0", "vibe-acp0.1.0", "0.1.0"];
for (const [index, output] of mistralCases.entries()) {
  compare(`mistral-version-${index}`, () => NATIVE_VERSION_PARSERS.mistral(output));
}

const cursorManifests: readonly string[] = [
  '{"version":"2026.09.28-64d2043"}',
  '{"version":" 2026.09.28-64d2043 "}',
  '{"version":"2026.09.28-12-34-56-abcdef1"}',
  '{"version":"2026.9.28-64d2043"}',
  '{"version":"2026.09.28-64D2043"}',
  '{"version":"2026.09.28-64d204"}',
  '{"version":"2026.09.28-64d2043x"}',
  "not json",
  '["2026.09.28-64d2043"]',
  '{"version":123}',
  "{}",
  '{"version":"2026.09.28-12-34-56-ABCDEF1"}',
];
for (const [index, manifest] of cursorManifests.entries()) {
  compare(`cursor-manifest-${index}`, () => parseCursorManifestVersion(manifest));
}

delete process.env.OPENBOT_CLI_SHAPES_DISABLED;

function hermesOracle(output: string): string | null {
  return output.match(/^(?:Hermes Agent v)?(\d+\.\d+\.\d+)\b/mu)?.[1] ?? null;
}

const hermesCases: readonly string[] = [
  "Hermes Agent v1.2.3",
  "1.2.3",
  " 1.2.3",
  "x\n1.2.3",
  "x\nHermes Agent v2.0.0",
  "Hermes Agent v1.2",
  "hermes agent v1.2.3",
  "1.2.3.4",
  "v1.2.3",
  "",
  "9.9.9\nextra 8.8.8",
];
for (const [index, output] of hermesCases.entries()) {
  const native = cliShapesOps.parseVersionNative("hermes", output);
  results.push({
    name: `hermes-version-${index}`,
    pass: native !== undefined && native === hermesOracle(output),
  });
}

function cursorOracle(output: string): string | null {
  const version = output.trim();
  return /^\d{4}\.\d{2}\.\d{2}(?:-\d{2}-\d{2}-\d{2})?-[0-9a-f]{7,40}$/u.test(version) ? version : null;
}

const cursorCases: readonly string[] = [
  "2026.09.28-64d2043",
  " 2026.09.28-64d2043 ",
  "2026.09.28-12-34-56-abcdef1",
  "2026.9.28-64d2043",
  "2026.09.28-64D2043",
  "2026.09.28-64d204",
  "2026.09.28-64d2043x",
  "2026.09.28-12-34-56-ABCDEF1",
];
for (const [index, output] of cursorCases.entries()) {
  const native = cliShapesOps.parseVersionNative("cursor", output);
  results.push({
    name: `cursor-version-${index}`,
    pass: native !== undefined && native === cursorOracle(output),
  });
}

results.push({
  name: "direct-cursor-manifest",
  pass:
    cliShapesOps.cursorManifestVersionNative('{"version":"2026.09.28-64d2043"}') === "2026.09.28-64d2043" &&
    cliShapesOps.cursorManifestVersionNative("not json") === null,
});

const extensionCases: ReadonlyArray<{ readonly pathext: string | undefined }> = [
  { pathext: undefined },
  { pathext: "" },
  { pathext: ".EXE;.BAT" },
  { pathext: " .EXE ; ; .cmd " },
  { pathext: ";;;" },
  { pathext: ".EXE;.exe;.EXE" },
];
for (const [index, entry] of extensionCases.entries()) {
  compare(`windows-extensions-${index}`, () => windowsPathExtensions(entry.pathext));
}

const runnableCases: ReadonlyArray<{ readonly path: string; readonly pathext: string | undefined }> = [
  { path: "node.exe", pathext: ".EXE" },
  { path: "C:\\tools\\node.EXE", pathext: ".EXE" },
  { path: "node", pathext: ".EXE" },
  { path: "x.cmd", pathext: undefined },
  { path: "dir.x/node", pathext: ".EXE" },
  { path: ".exe", pathext: undefined },
  { path: "a.b/c.exe", pathext: ".EXE" },
  { path: "x.bat", pathext: ".EXE;.BAT" },
];
for (const [index, entry] of runnableCases.entries()) {
  compare(`windows-runnable-${index}`, () => isWindowsRunnable(entry.path, entry.pathext));
}

function pathKeyOracle(folder: string): string {
  return folder.trim().replace(/\\+$/u, "").toLowerCase();
}

function mergeOracle(current: string, folders: readonly string[]): string | null {
  const known = new Set(current.split(";").map(pathKeyOracle));
  const added: string[] = [];
  for (const folder of folders) {
    const key = pathKeyOracle(folder);
    if (!key || known.has(key)) continue;
    known.add(key);
    added.push(folder);
  }
  if (added.length === 0) return null;
  return [current, ...added].filter((part) => part.length > 0).join(";");
}

const mergeCases: Array<{ readonly current: string; readonly folders: readonly string[] }> = [
  { current: "C:\\a;C:\\b", folders: ["C:\\b\\", "C:\\c", " c ", ""] },
  { current: "", folders: ["C:\\x"] },
  { current: "C:\\a", folders: [] },
  { current: "C:\\A", folders: ["c:\\a\\"] },
  { current: "C:\\a;", folders: ["C:\\b"] },
];
for (const [index, entry] of mergeCases.entries()) {
  const native = cliShapesOps.windowsPathMergeNative(entry.current, entry.folders);
  results.push({
    name: `windows-path-merge-${index}`,
    pass: native !== undefined && native === mergeOracle(entry.current, entry.folders),
  });
}

const MAC_LOGIN_SHELLS_ORACLE = new Set(["bash", "fish", "ksh", "sh", "zsh"]);

function loginOracle(platform: string, shell: string | undefined): { command: string; args: string[] } {
  const preferred = shell?.trim();
  if (platform !== "linux") {
    if (!preferred || !isAbsolute(preferred) || !MAC_LOGIN_SHELLS_ORACLE.has(basename(preferred))) {
      return { command: "/bin/zsh", args: ["-lic"] };
    }
  } else if (!preferred) {
    return { command: "/bin/sh", args: ["-lc"] };
  }
  return { command: preferred, args: preferred.endsWith("/sh") ? ["-lc"] : ["-lic"] };
}

const loginCases: Array<{ readonly platform: string; readonly shell: string | undefined }> = [
  { platform: "darwin", shell: "/bin/zsh" },
  { platform: "darwin", shell: "/usr/local/bin/fish" },
  { platform: "darwin", shell: "relative/zsh" },
  { platform: "darwin", shell: "/bin/csh" },
  { platform: "darwin", shell: undefined },
  { platform: "darwin", shell: "  /bin/bash  " },
  { platform: "linux", shell: undefined },
  { platform: "linux", shell: "" },
  { platform: "linux", shell: "/bin/sh" },
  { platform: "linux", shell: "relative/sh" },
  { platform: "linux", shell: "/usr/bin/zsh" },
  { platform: "win32", shell: "/bin/zsh" },
];
for (const [index, entry] of loginCases.entries()) {
  const preferred = entry.shell?.trim() ?? null;
  const native = cliShapesOps.loginShellNative({
    platform: entry.platform,
    preferred,
    preferredAbsolute: preferred ? isAbsolute(preferred) : false,
    preferredBasename: preferred ? basename(preferred) : null,
  });
  results.push({
    name: `login-shell-${index}`,
    pass: native !== undefined && JSON.stringify(native) === JSON.stringify(loginOracle(entry.platform, entry.shell)),
  });
}

function bundledOracle(entry: {
  readonly provider: string;
  readonly platform: string;
  readonly architecture: string;
  readonly resourcesPath: string | null;
}): string | null {
  const targetPlatform =
    entry.platform === "darwin" && (entry.architecture === "arm64" || entry.architecture === "x64")
      ? "mac"
      : entry.platform === "linux" && (entry.architecture === "x64" || entry.architecture === "arm64")
        ? "linux"
        : entry.platform === "win32" && entry.architecture === "x64"
          ? "win"
          : null;
  if (!targetPlatform) return null;
  const executable = entry.platform === "win32" ? `${entry.provider}.exe` : entry.provider;
  if (!entry.resourcesPath) {
    return resolve("build", entry.provider, targetPlatform, entry.architecture, "bin", executable);
  }
  const targetPath = entry.platform === "win32" ? win32 : posix;
  return targetPath.join(entry.resourcesPath, entry.provider, targetPlatform, entry.architecture, "bin", executable);
}

const bundledCases: Array<{
  readonly provider: string;
  readonly platform: string;
  readonly architecture: string;
  readonly resourcesPath: string | null;
}> = [
  { provider: "codex", platform: "darwin", architecture: "arm64", resourcesPath: "/opt/res" },
  { provider: "claude", platform: "darwin", architecture: "x64", resourcesPath: null },
  { provider: "grok", platform: "darwin", architecture: "arm64", resourcesPath: "" },
  { provider: "codex", platform: "linux", architecture: "x64", resourcesPath: "/opt/res" },
  { provider: "opencode", platform: "linux", architecture: "arm64", resourcesPath: null },
  { provider: "codex", platform: "win32", architecture: "x64", resourcesPath: "C:\\res" },
  { provider: "codex", platform: "win32", architecture: "arm64", resourcesPath: "/opt/res" },
  { provider: "claude", platform: "linux", architecture: "ia32", resourcesPath: null },
  { provider: "mistral", platform: "win32", architecture: "x64", resourcesPath: null },
];
for (const [index, entry] of bundledCases.entries()) {
  const native = cliShapesOps.bundledExecutableNative({
    ...entry,
    cwd: process.cwd(),
    hostWindows: process.platform === "win32",
  });
  results.push({
    name: `bundled-executable-${index}`,
    pass: native !== undefined && native === bundledOracle(entry),
  });
}

process.env.OPENBOT_CLI_SHAPES_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined-2",
  pass:
    cliShapesOps.parseVersionNative("pi", "pi 1.2.3") === undefined &&
    cliShapesOps.windowsPathMergeNative("C:\\a", ["C:\\b"]) === undefined &&
    cliShapesOps.bundledExecutableNative({
      provider: "codex",
      platform: "darwin",
      architecture: "arm64",
      resourcesPath: null,
      cwd: process.cwd(),
      hostWindows: false,
    }) === undefined,
});
delete process.env.OPENBOT_CLI_SHAPES_DISABLED;

compare("spawn-cmd-empty", () => cliSpawnTarget("x.cmd", [], "win32"));
compare("spawn-sh-plain", () => cliSpawnTarget("/usr/bin/tool.sh", ["a"], "win32"));
compare("spawn-cmd-upper", () => cliSpawnTarget("TOOL.CMD", ["a b"], "win32"));
compare("spawn-bat-percent", () =>
  cliSpawnTarget("C:\\tools\\100%.bat", ["%PATH%", 'say "hi"', "trailing\\"], "win32"),
);
compare("spawn-darwin-plain", () => cliSpawnTarget("x.cmd", ["a"], "darwin"));

const SHELL_SCRIPT_ORACLE = /^#!\s*\S*\/(?:env\s+)?(?:ba|da|z)?sh\b/u;
const EXEC_LINE_ORACLE = /^\s*exec\s+(?:-a\s+(?:"[^"]*"|'[^']*'|\S+)\s+)?(["']?)(\/[^"'\s]+)\1(?:\s|$)/u;

function execWrapperOracle(script: string): string | null {
  if (!SHELL_SCRIPT_ORACLE.test(script)) return null;
  const targets = script.split(/\r?\n/u).flatMap((line) => EXEC_LINE_ORACLE.exec(line)?.[2] ?? []);
  const target = targets.length === 1 ? targets[0] : undefined;
  return target && /codex/iu.test(posix.basename(target)) ? target : null;
}

const execWrapperCases: readonly string[] = [
  "#!/bin/sh\nexec /usr/local/bin/codex\n",
  "#!/usr/bin/env bash\nexec -a codex '/opt/codex/bin/codex' --flag\n",
  "#!/bin/bash\nexec /usr/bin/other\n",
  "#!/bin/bash\nexec /a/codex\nexec /b/codex\n",
  "not-a-script\nexec /a/codex\n",
  "#!/bin/sh\necho hi\n",
  "#!/bin/sh\nexec codex-relative\n",
  '#!/usr/bin/env zsh\nexec "/opt/codex" \n',
  "#!/bin/sh\nexec -a myname /opt/codex-launcher\n",
  "#! /bin/sh\nexec /opt/codex\n",
  "#!/bin/shx\nexec /opt/codex\n",
  "#!/bin/sh\nexec '/opt/mcodex/bin/tool' extra\n",
  "#!/bin/sh\r\nexec /opt/codex2\r\n",
  "#!/usr/bin/env\nexec /opt/codex\n",
];
delete process.env.OPENBOT_CLI_SHAPES_DISABLED;
for (const [index, script] of execWrapperCases.entries()) {
  const native = cliShapesOps.execWrapperTargetNative(script);
  results.push({
    name: `exec-wrapper-${index}`,
    pass: native !== undefined && native === execWrapperOracle(script),
  });
}

function npmFoldersOracle(root: string, name: string, windows: boolean): string[] {
  const mod = windows ? win32 : posix;
  const folders: string[] = [];
  for (let folder = mod.join(root, "bin"); ; folder = mod.dirname(folder)) {
    if (mod.basename(folder) !== "node_modules") folders.push(mod.join(folder, "node_modules", "@openai", name));
    if (mod.dirname(folder) === folder) return folders;
  }
}

const npmFolderCases: Array<{ readonly root: string; readonly name: string; readonly windows: boolean }> = [
  { root: "/usr/lib/node_modules/@openai/codex", name: "codex-linux-x64", windows: false },
  { root: "codex", name: "codex-darwin-arm64", windows: false },
  { root: "/codex", name: "codex-linux-arm64", windows: false },
  { root: "", name: "codex-linux-x64", windows: false },
  { root: "C:\\Users\\dev\\codex", name: "codex-win32-x64", windows: true },
  { root: "C:\\codex", name: "codex-win32-x64", windows: true },
  { root: "codex", name: "codex-win32-arm64", windows: true },
  { root: "C:\\", name: "codex-win32-x64", windows: true },
];
for (const [index, entry] of npmFolderCases.entries()) {
  const native = cliShapesOps.npmPackageFoldersNative(entry.root, entry.name, entry.windows);
  results.push({
    name: `npm-folders-${index}`,
    pass:
      native !== undefined &&
      JSON.stringify(native) === JSON.stringify(npmFoldersOracle(entry.root, entry.name, entry.windows)),
  });
}

const windowsJoinCases: Array<{ readonly root: string; readonly parts: readonly string[] }> = [
  { root: "C:\\Windows", parts: ["System32", "where.exe"] },
  { root: "", parts: ["System32", "reg.exe"] },
  { root: "C:/Windows/", parts: ["System32", "x.exe"] },
  { root: "C:\\Windows\\", parts: ["System32", "a\\b.exe"] },
];
for (const [index, entry] of windowsJoinCases.entries()) {
  const native = cliShapesOps.windowsJoinNative(entry.root, entry.parts);
  results.push({
    name: `windows-join-${index}`,
    pass: native !== undefined && native === win32.join(entry.root, ...entry.parts),
  });
}

function spawnOracle(
  executable: string,
  argv: readonly string[],
  platform: string,
): { command: string; args: string[]; windowsVerbatimArguments: boolean } {
  const launcher = platform === "win32" && [".bat", ".cmd"].includes(extname(executable).toLowerCase());
  if (!launcher) {
    return { command: executable, args: [...argv], windowsVerbatimArguments: false };
  }
  const commandLine = [`"${executable.replaceAll("%", "%%")}"`, ...argv.map(batchOracle)].join(" ");
  return {
    command: process.env.ComSpec?.trim() || "cmd.exe",
    args: ["/d", "/s", "/c", `"${commandLine}"`],
    windowsVerbatimArguments: true,
  };
}

const spawnCases: Array<{ readonly executable: string; readonly argv: readonly string[]; readonly platform: string }> =
  [
    { executable: "x.cmd", argv: [], platform: "win32" },
    { executable: "/usr/bin/tool.sh", argv: ["a"], platform: "win32" },
    { executable: "TOOL.CMD", argv: ["a b"], platform: "win32" },
    { executable: "C:\\tools\\100%.bat", argv: ["%PATH%", 'say "hi"', "trailing\\"], platform: "win32" },
    { executable: "x.cmd", argv: ["a"], platform: "darwin" },
    { executable: "x.ps1", argv: ["a"], platform: "win32" },
  ];
for (const [index, entry] of spawnCases.entries()) {
  const native = cliShapesOps.spawnTargetNative({
    executable: entry.executable,
    argv: entry.argv,
    launcher: entry.platform === "win32" && [".bat", ".cmd"].includes(extname(entry.executable).toLowerCase()),
    comspec: process.env.ComSpec?.trim() || "cmd.exe",
  });
  results.push({
    name: `spawn-target-${index}`,
    pass:
      native !== undefined &&
      JSON.stringify(native) === JSON.stringify(spawnOracle(entry.executable, entry.argv, entry.platform)),
  });
}

const NPM_SHIM_ENTRY_ORACLE = /(?:%~?dp0%?|\$basedir)[\\/]+([^"%\r\n]*?@openai[\\/]codex[\\/]bin[\\/]codex\.js)/iu;
const SCOOP_SHIM_PATH_ORACLE = /^\s*path\s*=\s*"?([^"\r\n]+?)"?\s*$/mu;
const BUN_SHIM_ENTRY_ORACLE = /@openai[\\/]codex[\\/]bin[\\/]codex\.js/u;
const CODEX_LAUNCHER_ORACLE = /^(?:volta-shim|mise|aqua-proxy)(?:\.exe)?$/iu;

for (const [name, head] of [
  ["cmd-dp0", '@echo off\r\n"%~dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n'],
  ["basedir", '"$basedir/node_modules/@openai/codex/bin/codex.js"'],
  ["no-entry", "echo nothing here"],
  ["wrong-path", '"%~dp0%\\other\\tool.js"'],
] as const) {
  results.push({
    name: `npm-shim-${name}`,
    pass: cliShapesOps.npmShimEntryNative(head) === (NPM_SHIM_ENTRY_ORACLE.exec(head)?.[1] ?? null),
  });
}

for (const [name, text] of [
  ["quoted", 'path = "C:\\apps\\codex\\codex.exe"\n'],
  ["unquoted", "other=1\npath=C:\\tools\\codex.exe\ntrailing=2"],
  ["absent", "nothing here\n"],
  ["spaces", '  path\t=\t"D:\\x\\codex.exe"  \n'],
] as const) {
  results.push({
    name: `scoop-shim-${name}`,
    pass: cliShapesOps.scoopShimPathNative(text) === (SCOOP_SHIM_PATH_ORACLE.exec(text)?.[1] ?? null),
  });
}

for (const [name, text, expected] of [
  ["bun-match", "xx@openai\\codex\\bin\\codex.jsyy", true],
  ["bun-slash", "@openai/codex/bin/codex.js", true],
  ["bun-miss", "@openai/codex/bin/other.js", false],
] as const) {
  results.push({
    name,
    pass: cliShapesOps.bunShimEntryNative(text) === expected && BUN_SHIM_ENTRY_ORACLE.test(text) === expected,
  });
}

for (const name of ["volta-shim", "Volta-Shim.EXE", "mise", "aqua-proxy.exe", "codex", "mise.exe.bak"]) {
  results.push({
    name: `launcher-${name}`,
    pass: cliShapesOps.codexLauncherNameNative(name) === CODEX_LAUNCHER_ORACLE.test(name),
  });
}

process.env.OPENBOT_CLI_SHAPES_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined-3",
  pass:
    cliShapesOps.execWrapperTargetNative("#!/bin/sh\nexec /opt/codex\n") === undefined &&
    cliShapesOps.npmPackageFoldersNative("/codex", "codex-linux-x64", false) === undefined &&
    cliShapesOps.spawnTargetNative({ executable: "x.cmd", argv: [], launcher: true, comspec: "cmd.exe" }) === undefined,
});
delete process.env.OPENBOT_CLI_SHAPES_DISABLED;

results.push({
  name: "bundled-path-assembly",
  pass:
    cliShapesOps.npmCodexProgramPathNative({
      vendorRoot: "/opt/codex/vendor",
      target: "x86_64-apple-darwin",
      windows: false,
      exists: true,
    }) === "/opt/codex/vendor/x86_64-apple-darwin/bin/codex" &&
    cliShapesOps.npmCodexProgramPathNative({
      vendorRoot: "C:\\codex\\vendor",
      target: "x86_64-pc-windows-msvc",
      windows: true,
      exists: false,
    }) === null &&
    cliShapesOps.bunShimEntryPathNative({ dir: "/tools/codex", windows: false, exists: true }) ===
      "/tools/install/global/node_modules/@openai/codex/bin/codex.js" &&
    cliShapesOps.shimJoinNative("/tools", "node_modules/@openai/codex/bin/codex.js", false) ===
      "/tools/node_modules/@openai/codex/bin/codex.js",
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} cli-shapes case(s) differ. See ${join(outDir, "report.json")}`);
}
