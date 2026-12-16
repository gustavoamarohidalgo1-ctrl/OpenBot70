import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import {
  agentFallbackMcpServers,
  findAgentMcpTool,
  isMcpServerTool,
  MCP_SERVER_TOOL_DEFINITIONS,
  mcpFallbackRunsServer,
  mcpToolCallResponse,
} from "../src/backend/agent/mcp-tools";
import { findAgentMcpToolNative, operations as mcpToolsOps } from "../src/backend/agent/mcp-tools-native";
import type { McpToolCallResult } from "../src/backend/mcp-probe";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mcp-tools-parity-e2e");

function libraryFile(): "openbot_mcp_tools.dll" | "libopenbot_mcp_tools.dylib" | "libopenbot_mcp_tools.so" {
  if (process.platform === "win32") return "openbot_mcp_tools.dll";
  if (process.platform === "darwin") return "libopenbot_mcp_tools.dylib";
  return "libopenbot_mcp_tools.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function config(overrides: Partial<McpServerConfig>): McpServerConfig {
  return {
    id: "cfg-1",
    name: "server",
    transport: "stdio",
    enabled: true,
    command: "",
    args: [],
    env: [],
    envPassthrough: [],
    workingDirectory: "",
    url: "",
    headers: [],
    ...overrides,
  };
}

interface Observed {
  readonly serverTool: boolean;
  readonly found: { readonly id: string; readonly tool: string } | null;
  readonly fallbackIds: string[];
  readonly runsStdio: boolean;
  readonly runsHttp: boolean;
  readonly response: ReturnType<typeof mcpToolCallResponse>;
}

function observe(
  tool: string,
  configs: readonly McpServerConfig[],
  enabled: readonly McpServerConfig[],
  savedIds: ReadonlySet<string>,
  agent: { readonly access?: "workspace" | "full"; readonly computerUse?: boolean },
): Observed {
  const found = findAgentMcpTool(configs, tool);
  const stdioConfig = enabled.find((entry) => entry.transport === "stdio") ?? enabled[0];
  const httpConfig = enabled.find((entry) => entry.transport === "http") ?? enabled[0];
  return {
    serverTool: isMcpServerTool(tool),
    found: found === null ? null : { id: found.config.id, tool: found.tool },
    fallbackIds: agentFallbackMcpServers(enabled, savedIds, agent).map((entry) => entry.id),
    runsStdio: stdioConfig === undefined ? false : mcpFallbackRunsServer(stdioConfig, agent),
    runsHttp: httpConfig === undefined ? false : mcpFallbackRunsServer(httpConfig, agent),
    response: mcpToolCallResponse({ content: [{ type: "text", text: "hi" }] }),
  };
}

interface ParityCase {
  readonly name: string;
  readonly tool: string;
  readonly configs: readonly McpServerConfig[];
  readonly enabled: readonly McpServerConfig[];
  readonly savedIds: ReadonlySet<string>;
  readonly agent: { readonly access?: "workspace" | "full"; readonly computerUse?: boolean };
}

function compare(entry: ParityCase): void {
  process.env.OPENBOT_MCP_TOOLS_DISABLED = "1";
  const expected = observe(entry.tool, entry.configs, entry.enabled, entry.savedIds, entry.agent);
  delete process.env.OPENBOT_MCP_TOOLS_DISABLED;
  const native = observe(entry.tool, entry.configs, entry.enabled, entry.savedIds, entry.agent);
  process.env.OPENBOT_MCP_TOOLS_DISABLED = "1";
  const fallback = observe(entry.tool, entry.configs, entry.enabled, entry.savedIds, entry.agent);
  delete process.env.OPENBOT_MCP_TOOLS_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name: entry.name, pass });
}

const GITHUB = config({ id: "openbot-github", name: "github" });
const COMPUTER = config({ id: "openbot-computer-use", name: "computer_use" });
const SAVED = config({ id: "saved-1", name: "docs" });
const UNSAVED = config({ id: "other-1", name: "extra" });
const RESERVED = config({ id: "saved-2", name: " OpenBot " });
const SAVED_HTTP = config({ id: "saved-3", name: "remote", transport: "http", url: "https://example.invalid" });
const ENABLED: readonly McpServerConfig[] = [GITHUB, COMPUTER, SAVED, UNSAVED, RESERVED, SAVED_HTTP];
const SAVED_IDS: ReadonlySet<string> = new Set(["saved-1", "saved-2", "saved-3", "openbot-computer-use"]);

const DEFAULTS = { configs: ENABLED, enabled: ENABLED, savedIds: SAVED_IDS, agent: {} } as const;

const CASES: readonly ParityCase[] = [
  { name: "server-tool-known", tool: "list_mcp_servers", ...DEFAULTS },
  { name: "server-tool-unknown", tool: "bogus_tool", ...DEFAULTS },
  { name: "find-direct-name", tool: "github.search", ...DEFAULTS },
  { name: "find-openbot-prefix", tool: "openbot_docs.read", ...DEFAULTS },
  { name: "find-empty-remainder", tool: "github.", ...DEFAULTS },
  { name: "find-no-match", tool: "unknown.tool", ...DEFAULTS },
  {
    name: "find-provider-transform",
    tool: "my_server_.do",
    configs: [config({ id: "spaced", name: "my server!" })],
    enabled: ENABLED,
    savedIds: SAVED_IDS,
    agent: {},
  },
  {
    name: "find-longest-wins",
    tool: "a.b.c",
    configs: [config({ id: "first", name: "a" }), config({ id: "second", name: "a.b" })],
    enabled: ENABLED,
    savedIds: SAVED_IDS,
    agent: {},
  },
  {
    name: "find-duplicate-first-wins",
    tool: "x.t",
    configs: [config({ id: "dup-1", name: "x" }), config({ id: "dup-2", name: "x" })],
    enabled: ENABLED,
    savedIds: SAVED_IDS,
    agent: {},
  },
  {
    name: "find-non-ascii-gate",
    tool: "café.t",
    configs: [config({ id: "uni", name: "café" })],
    enabled: ENABLED,
    savedIds: SAVED_IDS,
    agent: {},
  },
  {
    name: "fallback-workspace-enforced",
    tool: "github.search",
    configs: ENABLED,
    enabled: ENABLED,
    savedIds: SAVED_IDS,
    agent: { access: "workspace" },
  },
  {
    name: "fallback-computer-off-saved",
    tool: "github.search",
    configs: ENABLED,
    enabled: ENABLED,
    savedIds: SAVED_IDS,
    agent: { computerUse: false },
  },
  {
    name: "fallback-full-access",
    tool: "github.search",
    configs: ENABLED,
    enabled: ENABLED,
    savedIds: SAVED_IDS,
    agent: { access: "full" },
  },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_MCP_TOOLS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `mcp tools library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);
  for (const definition of MCP_SERVER_TOOL_DEFINITIONS) {
    compare({
      name: `server-tool-${definition.name}`,
      tool: definition.name,
      ...DEFAULTS,
    });
  }

  assert.equal(
    mcpToolsOps.isMcpServerToolNative(
      "list_mcp_servers",
      MCP_SERVER_TOOL_DEFINITIONS.map((d) => d.name),
    ),
    true,
  );
  const answers: readonly { readonly name: string; readonly answer: McpToolCallResult }[] = [
    { name: "response-text", answer: { content: [{ type: "text", text: "hello" }] } },
    {
      name: "response-image",
      answer: { content: [{ type: "image", data: "abc123", mimeType: "image/png" }] },
    },
    {
      name: "response-mixed",
      answer: {
        content: [
          { type: "text", text: "see" },
          { type: "image", data: "zz", mimeType: "image/jpeg" },
        ],
      },
    },
    { name: "response-error", answer: { content: [{ type: "text", text: "bad" }], isError: true } },
    { name: "response-empty-structured", answer: { content: [], structuredContent: { answer: 1 } } },
    { name: "response-empty-plain", answer: { content: [] } },
    {
      name: "response-resource-fallback",
      answer: { content: [{ type: "resource", resource: { uri: "file:///x", text: "body" } }] },
    },
  ];
  for (const entry of answers) {
    process.env.OPENBOT_MCP_TOOLS_DISABLED = "1";
    const expectedResponse = mcpToolCallResponse(entry.answer);
    delete process.env.OPENBOT_MCP_TOOLS_DISABLED;
    const nativeResponse = mcpToolCallResponse(entry.answer);
    process.env.OPENBOT_MCP_TOOLS_DISABLED = "1";
    const fallbackResponse = mcpToolCallResponse(entry.answer);
    delete process.env.OPENBOT_MCP_TOOLS_DISABLED;
    results.push({
      name: entry.name,
      pass:
        JSON.stringify(expectedResponse) === JSON.stringify(nativeResponse) &&
        JSON.stringify(expectedResponse) === JSON.stringify(fallbackResponse),
    });
  }
  for (const [provider, hidden] of [
    ["antigravity", false],
    ["codex", true],
    ["codex", false],
    ["claude", true],
  ] as const) {
    const expectedFallback = provider === "antigravity" || hidden;
    results.push({
      name: `tool-fallback-${provider}-${hidden}`,
      pass: mcpToolsOps.mcpToolCallFallbackNative(provider, hidden) === expectedFallback,
    });
  }
  assert.equal(mcpToolsOps.mcpToolCallFallbackNative("antigravity", false), true);

  assert.deepEqual(findAgentMcpToolNative(ENABLED, "github.search"), { config: GITHUB, tool: "search" });
  assert.equal(findAgentMcpToolNative(ENABLED, "nope.t"), null);

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
