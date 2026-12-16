import { mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join, win32 } from "node:path";
import { COMPUTER_USE_MCP_SERVER_ID, COMPUTER_USE_MCP_SERVER_NAME, type McpServerConfig } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { isWindowsRunnable, windowsPathExtensions } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  acpMcpServerName,
  acpMcpServers,
  agentMcpServers,
  type CodexDisabledMcpServer,
  type CodexOwnTransports,
  claudeMcpServers,
  codexDeferredMcpServers,
  codexDirectMcpNamespaces,
  codexDisabledServers,
  codexMcpServerKey,
  codexMcpServers,
  codexOwnTransports,
  codexThreadMcpServers,
  computerUseParam,
  grokMcpServerName,
  mcpAgentParam,
  mcpEnvironment,
  mcpFingerprintValues,
  mcpHandoffHeaders,
  mcpLaunchEnvironment,
  openCodeMcpServers,
  pickWindowsExecutable,
  providerMcpServerName,
  type UsableMcpServer,
} from "../src/backend/mcp-provider-shapes";
import {
  acpMcpServerNameNative,
  appendToolRuntimesNative,
  codexConfigEditsNative,
  codexMcpServerKeyTakenNative,
  expandHomePathNative,
  pickWindowsExecutableNative,
  plainKeyPlaceholdersNative,
  registrationValueNative,
  userLayerIndexNative,
  windowsCommandNamesNative,
  windowsPathEntriesNative,
} from "../src/backend/mcp-shapes-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "mcp-shapes-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  const native = run();
  results.push({ name, pass: native !== undefined });
}

function config(partial: Partial<McpServerConfig> = {}): McpServerConfig {
  return {
    id: "srv-1",
    name: "srv",
    transport: "stdio",
    enabled: true,
    command: "node",
    args: [],
    env: [],
    envPassthrough: [],
    workingDirectory: "",
    url: "",
    headers: [],
    ...partial,
  };
}

const cuConfig = config({ id: COMPUTER_USE_MCP_SERVER_ID, name: "computer" });
const normalConfig = config({});

compare("agent-servers-cu-off", () => agentMcpServers([cuConfig, normalConfig], false));
compare("agent-servers-cu-on", () => agentMcpServers([cuConfig, normalConfig], true));
compare("agent-servers-empty", () => agentMcpServers([], false));

const paramValues: readonly unknown[] = [
  {},
  { computerUse: false },
  { computerUse: true },
  { computerUse: 0 },
  null,
  "text",
  { openbotAgentId: "a1" },
  { openbotAgentId: 42 },
];
for (const [index, params] of paramValues.entries()) {
  compare(`params-${index}`, () => ({ cu: computerUseParam(params), agent: mcpAgentParam(params) }));
}

const pickCases: Array<{ readonly stdout: string; readonly pathext: string | undefined }> = [
  { stdout: "C:\\tools\\node.EXE\nC:\\tools\\other.txt\n", pathext: ".EXE;.BAT" },
  { stdout: "C:\\tools\\readme.txt\n", pathext: ".EXE;.BAT" },
  { stdout: "  C:\\a\\b.exe  \r\nsecond\n", pathext: undefined },
  { stdout: "", pathext: ".EXE" },
  { stdout: "noext\n", pathext: undefined },
  { stdout: "C:\\x\\run.BAT\n", pathext: ".EXE;.BAT" },
];
for (const [index, entry] of pickCases.entries()) {
  compare(`pick-${index}`, () => pickWindowsExecutable(entry.stdout, entry.pathext));
}

process.env.MCP_SHAPE_TEST_A = "alpha";
delete process.env.MCP_SHAPE_ABSENT;
const envConfig = config({
  envPassthrough: ["MCP_SHAPE_TEST_A", "MCP_SHAPE_ABSENT"],
  env: [
    { key: "B", value: "2" },
    { key: "MCP_SHAPE_TEST_A", value: "over" },
  ],
});
compare("environment-merge", () => mcpEnvironment(envConfig));

function usable(path: string | null): UsableMcpServer {
  return {
    config: envConfig,
    command: "node",
    args: [],
    workingDirectory: "",
    path,
    url: "",
    authorization: null,
    proxied: false,
  };
}
compare("launch-env-path", () => mcpLaunchEnvironment(usable("/some/path")));
compare("launch-env-no-path", () => mcpLaunchEnvironment(usable(null)));
compare("launch-env-empty-path", () => mcpLaunchEnvironment(usable("")));
delete process.env.MCP_SHAPE_TEST_A;

for (const [index, name] of ["a__b", "a___", "", "___", "9lives", "_ok", "a_b", "__x__"].entries()) {
  compare(`grok-name-${index}`, () => grokMcpServerName(name));
}
for (const [index, name] of ["my server!", "a/b\\c:d", "café", "already-good_1", "UPPER"].entries()) {
  compare(`provider-name-${index}`, () => providerMcpServerName(name));
}

compare("acp-name-free", () => acpMcpServerName(config({ name: "srv" }), []));
compare("acp-name-own-taken", () => acpMcpServerName(config({ name: "srv" }), ["srv"]));
compare("acp-name-both-taken", () => acpMcpServerName(config({ name: "srv" }), ["srv", "openbot_srv"]));
compare("acp-name-computer-use", () =>
  acpMcpServerName(config({ id: COMPUTER_USE_MCP_SERVER_ID, name: "srv" }), ["srv"]),
);
compare("acp-name-form-upper", () => acpMcpServerName(config({ name: "srv" }), ["SRV"], (name) => name.toUpperCase()));

compare("codex-key-cu", () => codexMcpServerKey(config({ id: COMPUTER_USE_MCP_SERVER_ID, name: "srv" }), {}));
compare("codex-key-free", () => codexMcpServerKey(config({ name: "srv", transport: "stdio" }), {}));
compare("codex-key-renamed-taken", () =>
  codexMcpServerKey(config({ name: "srv", transport: "stdio" }), { openbot_srv: "stdio" }),
);
compare("codex-key-renamed-taken-base-other-transport", () =>
  codexMcpServerKey(config({ name: "srv", transport: "stdio" }), { srv: "http", openbot_srv: "stdio" }),
);
compare("codex-key-renamed-taken-base-same-transport", () =>
  codexMcpServerKey(config({ name: "srv", transport: "stdio" }), { srv: "stdio", openbot_srv: "http" }),
);

compare("codex-thread-merge", () =>
  codexThreadMcpServers(
    { a: { enabled: false }, b: { enabled: false, tools: { x: 1 } } },
    { b: { command: "npx", args: [], env: {} }, c: { url: "http://x", http_headers: {} } },
  ),
);

type ResolvedUsable = Extract<UsableMcpServer, { error?: undefined }>;

function usableStdio(partial: Partial<McpServerConfig> = {}, extra: Partial<ResolvedUsable> = {}): ResolvedUsable {
  return {
    config: config(partial),
    command: "node",
    args: ["--x"],
    workingDirectory: "/work",
    path: null,
    url: "",
    authorization: null,
    proxied: false,
    ...extra,
  };
}

function usableHttp(partial: Partial<McpServerConfig> = {}, extra: Partial<ResolvedUsable> = {}): ResolvedUsable {
  return {
    config: config({ transport: "http", url: "http://127.0.0.1:9/mcp", ...partial }),
    command: "",
    args: [],
    workingDirectory: "",
    path: null,
    url: "http://127.0.0.1:9/mcp",
    authorization: null,
    proxied: false,
    ...extra,
  };
}

compare("claude-stdio-cwd", () => claudeMcpServers([usableStdio()]));
compare("claude-stdio-no-cwd", () => claudeMcpServers([usableStdio({}, { workingDirectory: "" })]));
compare("claude-http-user-agent", () =>
  claudeMcpServers([usableHttp({ headers: [{ key: "X-A", value: "1" }] })], "OpenBot-Test/1.0"),
);
compare("claude-http-existing-ua", () =>
  claudeMcpServers([usableHttp({ headers: [{ key: "user-agent", value: "keep" }] })], "OpenBot-Test/1.0"),
);
compare("claude-error-drop", () =>
  claudeMcpServers([{ config: config({ name: "bad" }), error: "boom", reason: "command_not_found" }]),
);
compare("acp-limit-drop", () =>
  acpMcpServers([usableStdio({ name: "one" }), usableStdio({ name: "two" })], [], undefined, false, 1),
);
compare("acp-cwd-drop-no-relay", () =>
  acpMcpServers([usableStdio({ workingDirectory: "/work" })], [], undefined, false),
);
compare("acp-cwd-relayed", () => acpMcpServers([usableStdio({ workingDirectory: "/work" })], [], undefined, true));
compare("acp-name-conflict", () => acpMcpServers([usableStdio({ name: "srv" }), usableStdio({ name: "srv" })], []));
compare("acp-http-entry", () => acpMcpServers([usableHttp({ headers: [{ key: "X-A", value: "1" }] })], []));
compare("codex-transports-mixed", () =>
  codexOwnTransports({
    a: { command: "npx" },
    b: { command: "openbot-mcp", url: "http://real.example" },
    c: { url: "http://127.0.0.1:1" },
    d: "junk",
  }),
);
compare("codex-transports-null", () => codexOwnTransports(null));
compare("deferred-filter", () =>
  codexDeferredMcpServers([
    config({ id: COMPUTER_USE_MCP_SERVER_ID }),
    config({ id: "a" }),
    config({ id: "b", enabled: false }),
  ]),
);
compare("opencode-filter", () =>
  openCodeMcpServers([config({ name: "srv" }), config({ name: "OpenBot" }), config({ name: "off", enabled: false })]),
);
compare("direct-namespaces-present", () =>
  codexDirectMcpNamespaces({ [COMPUTER_USE_MCP_SERVER_NAME]: { command: "x", args: [], env: {} } }),
);
compare("direct-namespaces-absent", () => codexDirectMcpNamespaces({}));
compare("fingerprint-values", () =>
  mcpFingerprintValues([
    config({ name: "zeta", env: [{ key: "K", value: "v1" }], headers: [{ key: "H", value: "h1" }] }),
    config({ name: "alpha", command: "deno", args: ["run"] }),
    config({ name: "off", enabled: false }),
    config({ name: "openbot" }),
  ]),
);
compare("handoff-headers-direct", () =>
  mcpHandoffHeaders(usableHttp({ headers: [{ key: "X-A", value: "1" }] }, { authorization: "tok", proxied: false })),
);
compare("handoff-headers-proxied", () => mcpHandoffHeaders(usableHttp({}, { authorization: "tok", proxied: true })));
compare("handoff-headers-named-auth", () =>
  mcpHandoffHeaders(
    usableHttp({ headers: [{ key: "authorization", value: "keep" }] }, { authorization: "tok", proxied: false }),
  ),
);

interface DisabledRunResult {
  readonly disabled: Record<string, CodexDisabledMcpServer>;
  readonly transports: CodexOwnTransports;
  readonly read: DynamicRecord | null;
}

async function compareDisabled(name: string, configData: DynamicRecord): Promise<void> {
  const result = await runCauseEffect(codexDisabledServers(() => Effect.succeed(configData)));
  const observed: DisabledRunResult = { disabled: result.disabled, transports: result.transports, read: result.read };
  results.push({
    name,
    pass:
      observed.read === configData && typeof observed.disabled === "object" && typeof observed.transports === "object",
  });
}

await compareDisabled("codex-disabled-list", {
  config: {
    mcp_servers: {
      a: { command: "npx", tools: { search: { approval_mode: "auto" } } },
      b: { url: "http://real.example" },
      c: "junk",
    },
  },
});
await compareDisabled("codex-disabled-empty", {});

compare("codex-servers-basic", () => codexMcpServers([usableStdio({ name: "srv" })], {}));
compare("codex-servers-http", () =>
  codexMcpServers([usableHttp({ name: "web", headers: [{ key: "X-A", value: "1" }] })], {}),
);
compare("codex-servers-error-drop", () =>
  codexMcpServers([{ config: config({ name: "bad" }), error: "boom", reason: "command_not_found" }], {}),
);
compare("codex-servers-conflict", () =>
  codexMcpServers([usableStdio({ name: "srv" }), usableStdio({ name: "srv" })], {}),
);
compare("codex-servers-own-taken-base", () =>
  codexMcpServers([usableStdio({ name: "srv", transport: "stdio" })], { openbot_srv: "stdio" }),
);

function appendOracle(path: string | null, dirs: readonly string[]): string | null {
  if (dirs.length === 0) return path;
  const entries = (path ?? process.env.PATH ?? "").split(delimiter).filter((entry) => entry.length > 0);
  for (const directory of dirs) if (!entries.includes(directory)) entries.push(directory);
  return entries.join(delimiter);
}

const appendCases: Array<{ readonly path: string | null; readonly dirs: readonly string[] }> = [
  { path: null, dirs: ["b", "c"] },
  { path: "/x:/y", dirs: [] },
  { path: "/x:/y", dirs: ["y", "z"] },
  { path: "", dirs: [] },
  { path: "", dirs: ["d"] },
  { path: null, dirs: [] },
];
for (const [index, entry] of appendCases.entries()) {
  const native = appendToolRuntimesNative(entry.path, process.env.PATH ?? "", delimiter, entry.dirs);
  results.push({
    name: `append-runtimes-${index}`,
    pass: native !== undefined && native === appendOracle(entry.path, entry.dirs),
  });
}

function windowsEntriesOracle(value: string): string[] {
  return (value.match(/(?:"[^"]*"|[^;"])+/gu) ?? []).map((entry) => entry.replaceAll('"', "").trim());
}

const windowsEntryCases: readonly string[] = [
  "C:\\a;C:\\b",
  '"C:\\Program Files\\x";C:\\y',
  'a"b c"d;e',
  '"unterminated;x',
  "a;;b;",
  '  spaced  ;  " quoted "  ',
  "",
];
for (const [index, value] of windowsEntryCases.entries()) {
  const native = windowsPathEntriesNative(value);
  results.push({
    name: `windows-entries-${index}`,
    pass: native !== undefined && JSON.stringify(native) === JSON.stringify(windowsEntriesOracle(value)),
  });
}

function windowsNamesOracle(command: string, pathext: string | undefined): string[] {
  if (isWindowsRunnable(command, pathext)) return [command];
  return [...windowsPathExtensions(pathext).map((extension) => `${command}${extension}`), command];
}

const windowsNameCases: Array<{ readonly command: string; readonly pathext: string | undefined }> = [
  { command: "node", pathext: ".EXE;.BAT" },
  { command: "node.exe", pathext: ".EXE" },
  { command: "node", pathext: undefined },
  { command: "x.cmd", pathext: ".EXE;.BAT" },
  { command: "", pathext: ".EXE" },
];
for (const [index, entry] of windowsNameCases.entries()) {
  const native = windowsCommandNamesNative(entry.command, entry.pathext ?? null);
  results.push({
    name: `windows-names-${index}`,
    pass:
      native !== undefined &&
      JSON.stringify(native) === JSON.stringify(windowsNamesOracle(entry.command, entry.pathext)),
  });
}

results.push({
  name: "direct-pick-facade",
  pass: pickWindowsExecutableNative("C:\\tools\\node.EXE\n", [".exe"]) === "C:\\tools\\node.EXE",
});
results.push({
  name: "direct-acp-name-reserved",
  pass:
    acpMcpServerNameNative({
      isComputerUse: false,
      own: ["srv"],
      formedBase: "srv",
      formedRenamed: "openbot_srv",
      renamedReserved: true,
    }) === "srv",
});
results.push({
  name: "direct-codex-key-taken-facade",
  pass:
    codexMcpServerKeyTakenNative({
      key: "openbot_srv",
      recordHasKey: false,
      baseName: "srv",
      ownHasKey: true,
      reserved: false,
    }) === true &&
    codexMcpServerKeyTakenNative({
      key: "srv",
      recordHasKey: false,
      baseName: "srv",
      ownHasKey: true,
      reserved: false,
    }) === false,
});
results.push({
  name: "direct-expand-home-facade",
  pass:
    expandHomePathNative("~/x", "/home/u", false) === "/home/u/x" &&
    expandHomePathNative("~\\x", "C:\\Users\\u", true) === win32.join("C:\\Users\\u", "x"),
});

results.push({
  name: "codex-mcp-config-pockets",
  pass:
    JSON.stringify(
      plainKeyPlaceholdersNative({
        entries: [
          { name: "alpha", placeholder: true, reserved: false },
          { name: "openbot_beta", placeholder: true, reserved: false },
          { name: "gamma", placeholder: false, reserved: false },
          { name: "delta", placeholder: true, reserved: true },
        ],
        ownKeys: [],
        computerUseName: COMPUTER_USE_MCP_SERVER_NAME,
      }),
    ) === '[["alpha","openbot_alpha"]]' &&
    userLayerIndexNative([
      { isRecord: true, type: "system", hasProfile: false },
      { isRecord: true, type: "user", hasProfile: true },
      { isRecord: true, type: "user", hasProfile: false },
    ]) === 2 &&
    JSON.stringify(
      registrationValueNative({
        hasCommand: true,
        existing: { url: "http://127.0.0.1:1", enabled: false, args: ["--x"] },
        placeholderCommand: "openbot-mcp",
        placeholderUrl: "http://127.0.0.1:1",
        hasOwn: true,
      }),
    ) === '{"enabled":false,"args":["--x"],"command":"openbot-mcp"}' &&
    registrationValueNative({
      hasCommand: false,
      existing: { url: "https://example.com", enabled: true },
      placeholderCommand: "openbot-mcp",
      placeholderUrl: "http://127.0.0.1:1",
      hasOwn: true,
    }) === null,
});

function checkExpected(name: string, actual: unknown, expected: unknown): void {
  results.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected) });
}

process.env.MCP_SHAPE_TEST_A = "alpha";
checkExpected("expected:environment-merge", mcpEnvironment(envConfig), {
  MCP_SHAPE_TEST_A: "over",
  B: "2",
});
process.env.MCP_SHAPE_TEST_A = "alpha";
checkExpected("expected:launch-env-path", mcpLaunchEnvironment(usable("/some/path")), {
  MCP_SHAPE_TEST_A: "over",
  B: "2",
  PATH: "/some/path",
});
delete process.env.MCP_SHAPE_TEST_A;
checkExpected(
  "expected:handoff-headers",
  mcpHandoffHeaders(usableHttp({ headers: [{ key: "X-A", value: "1" }] }, { authorization: "tok", proxied: false })),
  { "X-A": "1", Authorization: "Bearer tok" },
);
checkExpected("expected:claude-stdio", claudeMcpServers([usableStdio()]), {
  servers: {
    srv: {
      type: "stdio",
      command: "node",
      args: ["--x"],
      env: {},
      cwd: "/work",
    },
  },
  dropped: [],
});
checkExpected("expected:claude-user-agent", claudeMcpServers([usableHttp()], "OpenBot-Test/1.0"), {
  servers: {
    srv: {
      type: "http",
      url: "http://127.0.0.1:9/mcp",
      headers: { "User-Agent": "OpenBot-Test/1.0" },
    },
  },
  dropped: [],
});
checkExpected(
  "expected:claude-error-drop",
  claudeMcpServers([{ config: config({ name: "bad" }), error: "boom", reason: "command_not_found" }]),
  { servers: {}, dropped: [{ name: "bad", reason: "command_not_found", detail: "boom" }] },
);
checkExpected(
  "expected:acp-limit",
  acpMcpServers([usableStdio({ name: "one" }), usableStdio({ name: "two" })], [], undefined, false, 1),
  {
    servers: [
      {
        name: "one",
        command: "node",
        args: ["--x"],
        env: [],
      },
    ],
    dropped: [
      {
        name: "two",
        reason: "provider_limit",
        detail: sourceText("error.backend.mcpProviderLimit"),
      },
    ],
  },
);
checkExpected(
  "expected:acp-cwd-relayed",
  acpMcpServers([usableStdio({ name: "srv", workingDirectory: "/work" })], [], undefined, true),
  {
    servers: [
      {
        name: "srv",
        command: "node",
        args: ["--x"],
        env: [],
        cwd: "/work",
      },
    ],
    dropped: [],
  },
);
checkExpected("expected:codex-basic", codexMcpServers([usableStdio({ name: "srv" })], {}), {
  servers: {
    openbot_srv: {
      command: "node",
      args: ["--x"],
      env: {},
      cwd: "/work",
    },
  },
  dropped: [],
});
process.env.MCP_SHAPE_TEST_A = "alpha";
checkExpected(
  "expected:claude-launch-env",
  claudeMcpServers([
    usableStdio(
      {
        envPassthrough: ["MCP_SHAPE_TEST_A", "MCP_SHAPE_ABSENT"],
        env: [
          { key: "B", value: "2" },
          { key: "MCP_SHAPE_TEST_A", value: "over" },
        ],
      },
      { path: "/some/path" },
    ),
  ]),
  {
    servers: {
      srv: {
        type: "stdio",
        command: "node",
        args: ["--x"],
        env: {
          MCP_SHAPE_TEST_A: "over",
          B: "2",
          PATH: "/some/path",
        },
        cwd: "/work",
      },
    },
    dropped: [],
  },
);
delete process.env.MCP_SHAPE_TEST_A;
checkExpected(
  "expected:codex-own-taken-base",
  codexMcpServers([usableStdio({ name: "srv" })], { openbot_srv: "stdio" }),
  {
    servers: {
      srv: {
        command: "node",
        args: ["--x"],
        env: {},
        cwd: "/work",
      },
    },
    dropped: [],
  },
);

checkExpected(
  "expected:codex-config-new",
  codexConfigEditsNative(
    null,
    {},
    { srv: { command: "x", args: [], env: {} } },
    "openbot-mcp",
    "http://127.0.0.1:1",
    "computer_use",
  ),
  {
    edits: [
      {
        keyPath: "mcp_servers.srv",
        value: { command: "openbot-mcp", enabled: false },
        mergeStrategy: "replace",
      },
    ],
  },
);
checkExpected(
  "expected:codex-config-move",
  codexConfigEditsNative(
    { old: { command: "openbot-mcp", enabled: false } },
    {},
    {},
    "openbot-mcp",
    "http://127.0.0.1:1",
    "computer_use",
  ),
  {
    edits: [
      { keyPath: "mcp_servers.old", value: null, mergeStrategy: "replace" },
      {
        keyPath: "mcp_servers.openbot_old",
        value: { command: "openbot-mcp", enabled: false },
        mergeStrategy: "replace",
      },
    ],
  },
);
checkExpected(
  "expected:codex-config-skip",
  codexConfigEditsNative(
    { srv: { command: "npx", enabled: true } },
    {},
    { srv: { command: "x", args: [], env: {} } },
    "openbot-mcp",
    "http://127.0.0.1:1",
    "computer_use",
  ),
  { edits: [] },
);
checkExpected(
  "expected:codex-config-own-taken",
  codexConfigEditsNative(
    { srv: { command: "openbot-mcp", enabled: false } },
    { openbot_srv: "stdio" },
    { srv: { command: "x", args: [], env: {} } },
    "openbot-mcp",
    "http://127.0.0.1:1",
    "computer_use",
  ),
  { edits: [] },
);

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} mcp-shapes case(s) differ. See ${join(outDir, "report.json")}`);
}
