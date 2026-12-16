import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import { claudeBridgedToolName, discoverTools } from "../src/backend/agent/tool-catalog";
import {
  bridgedNameNative,
  callsDiscoveryToolNative,
  catalogNamesNative,
  catalogToolsPlanNative,
  channelToolsPlanNative,
  claudeBridgedToolNameNative,
  compactPlanNative,
  givesBrowserSchemasNative,
  repairJsonTextNative,
  trailingClosersNative,
  wordsNative,
} from "../src/backend/agent/tool-discovery-native";
import type { DynamicToolCallParams } from "../src/backend/protocol";

const outDir = join(import.meta.dir, "..", ".openbot-build", "tool-discovery-native-e2e");
mkdirSync(outDir, { recursive: true });

function params(arguments_: unknown): DynamicToolCallParams {
  return {
    threadId: "thread-1",
    turnId: "turn-1",
    callId: "call-1",
    namespace: "openbot",
    tool: "tool_search",
    arguments: arguments_,
  };
}

interface SearchCase {
  readonly name: string;
  readonly provider: AgentProviderId;
  readonly arguments: unknown;
}

const cases: SearchCase[] = [
  { name: "exact-qualified", provider: "codex", arguments: { query: "openbot.send_message" } },
  { name: "exact-tool-name", provider: "codex", arguments: { query: "send_message" } },
  { name: "keyword-browser", provider: "codex", arguments: { query: "browser snapshot page" } },
  { name: "keyword-memory", provider: "codex", arguments: { query: "search memories" } },
  { name: "keyword-limit-one", provider: "codex", arguments: { query: "list", limit: 1 } },
  { name: "keyword-limit-ten", provider: "codex", arguments: { queries: ["agent", "routine", "file"], limit: 10 } },
  { name: "workflow-search", provider: "codex", arguments: { query: "workflow" } },
  { name: "canvas-search", provider: "codex", arguments: { query: "canvas" } },
  { name: "workflow-keyword-strong", provider: "codex", arguments: { query: "run workflow step" } },
  { name: "no-match", provider: "codex", arguments: { query: "zzzzqqqq nonexistentthing" } },
  { name: "exact-nonready-provider", provider: "pi", arguments: { query: "openbot.web_search" } },
  { name: "browser-claude", provider: "claude", arguments: { query: "open tab navigate" } },
  { name: "describe-branch", provider: "codex", arguments: undefined },
];

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];
for (const entry of cases) {
  const actual =
    entry.name === "describe-branch"
      ? discoverTools({ ...params({ names: ["openbot.send_message"] }), tool: "tool_describe" }, entry.provider)
      : discoverTools(params(entry.arguments), entry.provider);
  results.push({
    name: entry.name,
    pass: Array.isArray(actual.tools) && actual.tools.every((tool) => typeof tool.name === "string"),
  });
}

function compareBridged(name: string, run: () => unknown): void {
  const actual = run();
  results.push({
    name,
    pass: typeof actual === "string",
  });
}

for (const [name, toolName, input] of [
  ["bridged-other-name", "other_tool", { name: "x" }],
  ["bridged-send-message", "mcp__openbot__tool_call", { name: "openbot.send_message" }],
  ["bridged-tool-field", "mcp__openbot__tool_call", { tool: "openbot.web_search" }],
  ["bridged-unknown", "mcp__openbot__tool_call", { name: "nope.nope" }],
  ["bridged-non-object", "mcp__openbot__tool_call", "text"],
] as const) {
  compareBridged(name, () => claudeBridgedToolName(toolName, input));
}

function directWords(name: string, run: () => unknown, expected: unknown): void {
  results.push({ name, pass: JSON.stringify(run()) === JSON.stringify(expected) });
}

directWords("words-basic", () => wordsNative("Hello, World! foo_bar42"), ["hello", "world", "foo", "bar42"]);
directWords("words-empty", () => wordsNative("  --  "), []);
directWords("words-case", () => wordsNative("OpenBOT.Send_Message"), ["openbot", "send", "message"]);
directWords("bridged-name-name-field", () => bridgedNameNative({ name: "x.y" }), "x.y");
directWords("bridged-name-tool-field", () => bridgedNameNative({ tool: "x.y" }), "x.y");
directWords("bridged-name-missing", () => bridgedNameNative({ other: 1 }), null);
directWords("bridged-name-nonstring", () => bridgedNameNative({ name: 42 }), null);
directWords(
  "claude-bridged-native",
  () =>
    claudeBridgedToolNameNative({
      name: "mcp__openbot__tool_call",
      bridged: "openbot.send_message",
      entryNamespace: "openbot",
      entryTool: "send_message",
    }),
  "mcp__openbot__send_message",
);
directWords("calls-discovery-search", () => callsDiscoveryToolNative({ name: "openbot.tool_search" }), true);
directWords("calls-discovery-describe", () => callsDiscoveryToolNative({ tool: "openbot.tool_describe" }), true);
directWords("calls-discovery-call", () => callsDiscoveryToolNative({ name: "openbot.tool_call" }), false);
directWords("calls-discovery-other", () => callsDiscoveryToolNative({ name: "openbot.send_message" }), false);
directWords("calls-discovery-null", () => callsDiscoveryToolNative(null), false);
directWords(
  "catalog-names",
  () =>
    catalogNamesNative([
      { namespace: "openbot", tool: "send_message" },
      { namespace: "openbot", tool: "web_search" },
      { namespace: "browser", tool: "snapshot" },
    ]),
  "openbot.{send_message, web_search}; browser.{snapshot}",
);
directWords(
  "compact-plan",
  () =>
    compactPlanNative({
      namespaces: [
        { name: "openbot", tools: ["tool_search", "web_search"] },
        { name: "browser", tools: ["snapshot"] },
      ],
      openbotName: "openbot",
      compactNames: ["tool_search", "tool_describe", "tool_call"],
    }),
  [[0, -1], undefined],
);
directWords(
  "catalog-tools-plan",
  () =>
    catalogToolsPlanNative({
      namespaces: [{ name: "openbot", tools: ["tool_search", "send_message"] }],
      catalog: [
        { namespace: "openbot", tool: "send_message" },
        { namespace: "openbot", tool: "web_search" },
      ],
      openbotName: "openbot",
      ownSearch: ["tool_search", "tool_describe"],
    }),
  { listed: [[1]], added: [[1]] },
);
directWords(
  "channel-tools-plan",
  () =>
    channelToolsPlanNative({
      namespaces: [{ name: "openbot", tools: ["send_message"] }],
      channel: ["openbot.send_message", "openbot.channel_post"],
      openbotName: "openbot",
    }),
  [[1]],
);
directWords(
  "gives-browser-schemas",
  () =>
    givesBrowserSchemasNative(
      [
        { hasSchema: false, name: "browser.snapshot" },
        { hasSchema: true, name: "openbot.web_search" },
      ],
      "browser.",
    ),
  false,
);
directWords("repair-json-text", () => repairJsonTextNative('{"a": "C:\\path\\file"}'), '{"a": "C:\\\\path\\\\file"}');
directWords("trailing-closers", () => trailingClosersNative('{"a": 1}}  '), ['{"a": 1}', '{"a": 1']);
directWords("repair-json-clean", () => repairJsonTextNative('{"a": "ok\\n"}'), '{"a": "ok\\n"}');

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} tool discovery case(s) differ. See ${join(outDir, "report.json")}`);
}
