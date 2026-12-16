import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { RequestError } from "@agentclientprotocol/sdk";
import {
  agentProviderAccount,
  isArchivedThreadError,
  isCodexCompactionRefusal,
  isCodexContextOverflow,
  isCodexLiveSearchFallback,
  isCodexMissingRollout,
  isCodexRolloutPending,
  isCodexThreadInUse,
  isCodexTurnNotRunning,
  isMissingProviderSessionError,
  isNonActionableCodexWarning,
  isToolItem,
  openBotTool,
  refusedSessionFailure,
  toolFailed,
  toolProgressText,
  toolTraceDetail,
  toolUsage,
} from "../src/backend/agent/thread-items";
import { codexErrorFlagsNative, messageClassifiersNative } from "../src/backend/agent/thread-items-native";
import type { AgentProvider } from "../src/backend/agent-client";
import {
  MissingClaudeSessionError,
  MissingPiSessionError,
  reportsMissingClaudeSession,
} from "../src/backend/agent-client";
import { AppServerError } from "../src/backend/codex-app-server-error";

function isMissingClaudeSession(provider: AgentProvider, message: string): boolean {
  return provider === "claude" && reportsMissingClaudeSession(message);
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/thread-items-parity-e2e");

function libraryFile(): "openbot_thread_items.dll" | "libopenbot_thread_items.dylib" | "libopenbot_thread_items.so" {
  if (process.platform === "win32") return "openbot_thread_items.dll";
  if (process.platform === "darwin") return "libopenbot_thread_items.dylib";
  return "libopenbot_thread_items.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

interface Observed {
  readonly warning: boolean;
  readonly liveSearch: boolean;
  readonly archived: boolean;
  readonly missingRollout: boolean;
  readonly rolloutPending: boolean;
  readonly turnNotRunning: boolean;
  readonly compactionRefusal: boolean;
  readonly threadInUse: boolean;
  readonly contextCodex: boolean;
  readonly contextOther: boolean;
}

interface ParityCase {
  readonly name: string;
  readonly error: unknown;
  readonly message: string;
}

function observe(entry: ParityCase): Observed {
  return {
    warning: isNonActionableCodexWarning(entry.message),
    liveSearch: isCodexLiveSearchFallback(entry.message),
    archived: isArchivedThreadError(entry.error),
    missingRollout: isCodexMissingRollout(entry.error),
    rolloutPending: isCodexRolloutPending(entry.error),
    turnNotRunning: isCodexTurnNotRunning(entry.error),
    compactionRefusal: isCodexCompactionRefusal(entry.error),
    threadInUse: isCodexThreadInUse(entry.error),
    contextCodex: isCodexContextOverflow("codex", entry.message, "contextWindowExceeded"),
    contextOther: isCodexContextOverflow("claude", entry.message, null),
  };
}

function compare(entry: ParityCase): void {
  process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
  const expected = observe(entry);
  delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
  const native = observe(entry);
  process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
  const fallback = observe(entry);
  delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name: entry.name, pass });
}

function app(message: string, code: number, data?: unknown): AppServerError {
  return new AppServerError(message, code, data);
}

const LIVE_SEARCH =
  "Configured value for `web_search_mode` is disallowed by requirements; falling back to required value Live.";

const CASES: readonly ParityCase[] = [
  { name: "plain-error", error: new Error("boom"), message: "boom" },
  { name: "null-error", error: null, message: "" },
  { name: "string-error", error: "boom", message: "boom" },
  { name: "warning-skills", error: app("x", -1), message: "Skill descriptions were shortened to fit the prompt" },
  { name: "warning-features", error: app("x", -1), message: "`[features].multi_agent` is deprecated. Use x" },
  { name: "warning-case-differs", error: app("x", -1), message: "skill descriptions were shortened to fit" },
  { name: "warning-none", error: app("x", -1), message: "All good" },
  { name: "live-search-exact", error: app("x", -1), message: `${LIVE_SEARCH} Details` },
  { name: "live-search-truncated", error: app("x", -1), message: LIVE_SEARCH.slice(0, -1) },
  { name: "archived-lower", error: app("thread is archived now", -32600), message: "thread is archived now" },
  { name: "archived-upper", error: app("IS ARCHIVED", -32600), message: "IS ARCHIVED" },
  { name: "archived-word-tail", error: app("is archivedd", -32600), message: "is archivedd" },
  {
    name: "missing-rollout-pattern",
    error: app("invalid paginated history lineage for abc: missing source rollout", -32600),
    message: "invalid paginated history lineage for abc: missing source rollout",
  },
  {
    name: "missing-rollout-not-loaded",
    error: app("thread not loaded: abc", -32600),
    message: "thread not loaded: abc",
  },
  {
    name: "missing-rollout-wrong-code",
    error: app("thread not loaded: abc", -32601),
    message: "thread not loaded: abc",
  },
  {
    name: "pending-materialize",
    error: app("thread x is not materialized yet", -32600),
    message: "thread x is not materialized yet",
  },
  {
    name: "pending-list-turns",
    error: app("list_turns is not supported yet", -32601),
    message: "list_turns is not supported yet",
  },
  {
    name: "pending-other-method",
    error: app("other is not supported yet", -32601),
    message: "other is not supported yet",
  },
  {
    name: "pending-wrong-code",
    error: app("list_turns is not supported yet", -32600),
    message: "list_turns is not supported yet",
  },
  { name: "turn-not-found-start", error: app("Thread Not Found: abc", -32600), message: "Thread Not Found: abc" },
  {
    name: "turn-not-found-mid",
    error: app("prefix thread not found: abc", -32600),
    message: "prefix thread not found: abc",
  },
  { name: "turn-no-active", error: app("no active turn to interrupt", -32600), message: "no active turn to interrupt" },
  {
    name: "compaction-refusal",
    error: app("failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact }", -32603),
    message: "failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact }",
  },
  {
    name: "compaction-wrong-code",
    error: app("failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact }", -32600),
    message: "failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact }",
  },
  {
    name: "thread-in-use",
    error: app("thread already has an active writer", -32600),
    message: "thread already has an active writer",
  },
  {
    name: "thread-in-use-wrong-code",
    error: app("thread already has an active writer", -32603),
    message: "thread already has an active writer",
  },
  {
    name: "context-overflow-message",
    error: app("x", -1),
    message: "I ran out of room in the model's context window",
  },
  { name: "context-overflow-upper", error: app("x", -1), message: "RAN OUT OF ROOM IN THE MODEL'S CONTEXT WINDOW" },
  { name: "archived-non-ascii-gate", error: app("café is archived", -32600), message: "café is archived" },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_THREAD_ITEMS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `thread items library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  const sessionCases: readonly {
    readonly name: string;
    readonly error: unknown;
    readonly provider: Parameters<typeof isMissingProviderSessionError>[1];
  }[] = [
    { name: "session-request-error", error: new RequestError(-32600, "session not found"), provider: "codex" },
    { name: "session-claude-missing", error: new MissingClaudeSessionError("t1"), provider: "claude" },
    { name: "session-claude-error-pi-provider", error: new MissingClaudeSessionError("t1"), provider: "pi" },
    { name: "session-pi-missing-claude", error: new MissingPiSessionError(), provider: "claude" },
    { name: "session-pi-missing-codex", error: new MissingPiSessionError(), provider: "codex" },
    { name: "session-codex-not-found", error: app("thread not found: abc", -32600), provider: "codex" },
    { name: "session-codex-error-claude-provider", error: app("thread not found: abc", -32600), provider: "claude" },
    { name: "session-grok-excluded", error: new Error("unknown grok session"), provider: "grok" },
    { name: "session-opencode-excluded", error: new Error("session not found"), provider: "opencode" },
    { name: "session-pi-not-found", error: new Error("Session XYZ not found"), provider: "pi" },
    { name: "session-pi-reversed", error: new Error("not found: session xyz"), provider: "pi" },
    { name: "session-pi-does-not-exist", error: new Error("session does not exist"), provider: "pi" },
    { name: "session-muse-regex", error: new Error("unknown session"), provider: "muse" },
    { name: "session-string-cause", error: "session not found", provider: "pi" },
    { name: "session-unrelated", error: new Error("unrelated failure"), provider: "pi" },
    { name: "session-non-ascii-gate", error: new Error("café session not found"), provider: "pi" },
  ];
  for (const entry of sessionCases) {
    process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
    const expectedSession = isMissingProviderSessionError(entry.error, entry.provider);
    delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
    const nativeSession = isMissingProviderSessionError(entry.error, entry.provider);
    process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
    const fallbackSession = isMissingProviderSessionError(entry.error, entry.provider);
    delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
    results.push({
      name: entry.name,
      pass: expectedSession === nativeSession && expectedSession === fallbackSession,
    });
  }

  const toolCases: readonly {
    readonly name: string;
    readonly item: Parameters<typeof toolFailed>[0];
    readonly accountId?: string;
  }[] = [
    { name: "tool-failed-status", item: { type: "dynamicToolCall", status: "failed" } },
    { name: "tool-declined-status", item: { type: "commandExecution", status: "declined" } },
    { name: "tool-exit-nonzero", item: { type: "commandExecution", status: "completed", exitCode: 2 } },
    { name: "tool-exit-zero", item: { type: "commandExecution", status: "completed", exitCode: 0 } },
    { name: "tool-running", item: { type: "dynamicToolCall", status: "running" } },
    { name: "tool-websearch", item: { type: "webSearch" } },
    { name: "tool-filechange", item: { type: "fileChange" } },
    { name: "tool-agent-message", item: { type: "agentMessage", status: "completed" } },
    { name: "tool-exit-string", item: { type: "dynamicToolCall", exitCode: "1" } },
    { name: "tool-account-custom", item: { type: "agentMessage" }, accountId: "acct-9" },
    { name: "tool-account-empty", item: { type: "agentMessage" }, accountId: "" },
    { name: "tool-account-default", item: { type: "agentMessage" }, accountId: "default" },
    { name: "tool-non-ascii-type-gate", item: { type: "caféToolCall" } },
  ];
  for (const entry of toolCases) {
    const runTool = (): { readonly failed: boolean; readonly isTool: boolean; readonly account: string | null } => ({
      failed: toolFailed(entry.item),
      isTool: isToolItem(entry.item),
      account: agentProviderAccount({ providerAccountId: entry.accountId }),
    });
    process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
    const expectedTool = runTool();
    delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
    const nativeTool = runTool();
    process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
    const fallbackTool = runTool();
    delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
    results.push({
      name: entry.name,
      pass:
        JSON.stringify(expectedTool) === JSON.stringify(nativeTool) &&
        JSON.stringify(expectedTool) === JSON.stringify(fallbackTool),
    });
  }

  const usageCases: readonly { readonly name: string; readonly item: Parameters<typeof toolUsage>[0] }[] = [
    { name: "usage-codex-command-failed", item: { type: "commandExecution", status: "failed" } },
    { name: "usage-codex-web-search", item: { type: "webSearch", status: "completed" } },
    { name: "usage-agent-message-null", item: { type: "agentMessage", status: "completed" } },
    { name: "usage-mcp-call", item: { type: "mcpToolCall", server: "srv", tool: "read", status: "completed" } },
    { name: "usage-mcp-call-empty-server", item: { type: "mcpToolCall", server: "", tool: "read" } },
    { name: "usage-dynamic-namespaced", item: { type: "dynamicToolCall", namespace: "openbot", tool: "send_message" } },
    { name: "usage-dynamic-plain", item: { type: "dynamicToolCall", tool: "local" } },
    { name: "usage-toolcall-acp-kind", item: { type: "toolCall", toolKind: "execute" } },
    { name: "usage-toolcall-acp-unknown", item: { type: "toolCall", toolKind: "unknown_kind" } },
    { name: "usage-toolcall-claude-bash", item: { type: "toolCall", name: "Bash" } },
    { name: "usage-toolcall-claude-read", item: { type: "toolCall", name: "Read", status: "failed" } },
    { name: "usage-toolcall-mcp-name", item: { type: "toolCall", name: "mcp__srv__read_file" } },
    { name: "usage-toolcall-mcp-double", item: { type: "toolCall", name: "mcp__srv__a__b" } },
    { name: "usage-toolcall-plain-name", item: { type: "toolCall", name: "something" } },
    {
      name: "usage-acp-bridged-server-tool",
      item: {
        type: "toolCall",
        toolKind: "execute",
        name: "Run something",
        arguments: { ServerName: "openbot", ToolName: "send_message" },
      },
    },
    {
      name: "usage-acp-openbot-tool-call",
      item: {
        type: "toolCall",
        toolKind: "execute",
        name: "Run mcp_openbot_tool_call?",
        arguments: { name: "send_message" },
      },
    },
  ];
  for (const entry of usageCases) {
    process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
    const expectedUsage = toolUsage(entry.item);
    delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
    const nativeUsage = toolUsage(entry.item);
    process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
    const fallbackUsage = toolUsage(entry.item);
    delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
    results.push({
      name: entry.name,
      pass:
        JSON.stringify(expectedUsage) === JSON.stringify(nativeUsage) &&
        JSON.stringify(expectedUsage) === JSON.stringify(fallbackUsage),
    });
  }

  const nameCases: readonly { readonly name: string; readonly item: Parameters<typeof openBotTool>[0] }[] = [
    { name: "names-dynamic-send", item: { type: "dynamicToolCall", namespace: "openbot", tool: "send_message" } },
    { name: "names-toolcall-openbot-mcp", item: { type: "toolCall", name: "mcp__openbot__send_message" } },
    { name: "names-toolcall-browser-mcp", item: { type: "toolCall", name: "mcp__openbot_browser__snapshot" } },
    { name: "names-browser-click", item: { type: "dynamicToolCall", namespace: "openbot_browser", tool: "click" } },
    { name: "names-mcp-openbot-server", item: { type: "mcpToolCall", server: "openbot", tool: "send_message" } },
    { name: "names-mcp-other-server", item: { type: "mcpToolCall", server: "other", tool: "x" } },
    { name: "names-agent-message", item: { type: "agentMessage" } },
    {
      name: "names-bridged-openbot",
      item: { type: "dynamicToolCall", tool: "mcp__openbot__tool_call", arguments: { name: "list_channels" } },
    },
    {
      name: "names-acp-bridged",
      item: {
        type: "toolCall",
        toolKind: "execute",
        name: "Run something",
        arguments: { ServerName: "openbot", ToolName: "send_message" },
      },
    },
  ];
  for (const entry of nameCases) {
    const runNames = (): { readonly openBot: string | null; readonly progress: string | null } => ({
      openBot: openBotTool(entry.item),
      progress: toolProgressText(entry.item, false),
    });
    process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
    const expectedNames = runNames();
    delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
    const nativeNames = runNames();
    process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
    const fallbackNames = runNames();
    delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
    results.push({
      name: entry.name,
      pass:
        JSON.stringify(expectedNames) === JSON.stringify(nativeNames) &&
        JSON.stringify(expectedNames) === JSON.stringify(fallbackNames),
    });
  }

  const traceCases: readonly { readonly name: string; readonly item: Parameters<typeof toolTraceDetail>[0] }[] = [
    { name: "trace-command-only", item: { type: "commandExecution", command: "ls -la" } },
    {
      name: "trace-send-recipients",
      item: {
        type: "dynamicToolCall",
        namespace: "openbot",
        tool: "send_message",
        arguments: { recipientAgentIds: ["a1", "b2"] },
      },
    },
    {
      name: "trace-bridged-recipients",
      item: {
        type: "dynamicToolCall",
        tool: "mcp__openbot__tool_call",
        arguments: { name: "send_message", arguments: { recipientAgentIds: ["x1"] } },
      },
    },
    {
      name: "trace-string-arguments",
      item: {
        type: "dynamicToolCall",
        namespace: "openbot",
        tool: "send_message",
        arguments: JSON.stringify({ recipientAgentIds: ["s1"] }),
      },
    },
    {
      name: "trace-invalid-json",
      item: { type: "dynamicToolCall", namespace: "openbot", tool: "send_message", arguments: "{not json" },
    },
    {
      name: "trace-recipient-filtering",
      item: {
        type: "dynamicToolCall",
        namespace: "openbot",
        tool: "send_message",
        arguments: { recipientAgentIds: ["", "ok-1", 42, "x".repeat(300), null, "ok-2"] },
      },
    },
    {
      name: "trace-recipient-many",
      item: {
        type: "dynamicToolCall",
        namespace: "openbot",
        tool: "send_message",
        arguments: {
          recipientAgentIds: Array.from({ length: 30 }, (_, index) => `agent-${index}`),
        },
      },
    },
    {
      name: "trace-non-send-recipients",
      item: {
        type: "dynamicToolCall",
        namespace: "openbot",
        tool: "list_channels",
        arguments: { recipientAgentIds: ["a1"] },
      },
    },
    {
      name: "trace-astral-gate",
      item: {
        type: "dynamicToolCall",
        namespace: "openbot",
        tool: "send_message",
        arguments: { recipientAgentIds: ["\u{1F680}-1"] },
      },
    },
  ];
  for (const entry of traceCases) {
    process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
    const expectedTrace = toolTraceDetail(entry.item);
    delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
    const nativeTrace = toolTraceDetail(entry.item);
    process.env.OPENBOT_THREAD_ITEMS_DISABLED = "1";
    const fallbackTrace = toolTraceDetail(entry.item);
    delete process.env.OPENBOT_THREAD_ITEMS_DISABLED;
    results.push({
      name: entry.name,
      pass:
        JSON.stringify(expectedTrace) === JSON.stringify(nativeTrace) &&
        JSON.stringify(expectedTrace) === JSON.stringify(fallbackTrace),
    });
  }

  const unconfigured = codexErrorFlagsNative(app("gone", -32600, { type: "modelProviderNotConfigured" }));
  assert.equal(unconfigured?.missingThread, true, "native missing-thread fixture");
  const midNotFound = codexErrorFlagsNative(app("prefix thread not found: abc", -32600));
  assert.equal(midNotFound?.missingThread, true, "native mid not-found fixture");
  assert.equal(midNotFound?.turnNotRunning, false, "anchored not-found fixture");
  assert.equal(isCodexContextOverflow("codex", "unrelated", "contextWindowExceeded"), true);

  const missing = "No conversation found with session ID sample";
  for (const provider of ["claude", "antigravity", "codex"] as const) {
    const expected = provider === "claude";
    results.push({
      name: `missing-conversation-${provider}`,
      pass:
        isMissingClaudeSession(provider, missing) === expected &&
        (refusedSessionFailure(provider, missing) !== null) === expected &&
        !isMissingClaudeSession(provider, "Conversation ready"),
    });
  }

  results.push({
    name: "message-classifiers",
    pass:
      messageClassifiersNative("codex", "encrypted_content was not issued to this caller")?.foreignReasoning === true &&
      messageClassifiersNative("codex", "text content blocks must be non-empty")?.blankHistory === true &&
      messageClassifiersNative("codex", "Items are not persisted when `store` is set to false")?.unstoredItem ===
        true &&
      messageClassifiersNative("codex", '{"detail": "Bad Request"}')?.bareBadRequest === true &&
      messageClassifiersNative("codex", "Audio input is not supported")?.refusedAudio === true &&
      messageClassifiersNative("opencode", "messages.3.output_config is invalid")?.rejectedOpenCode === true &&
      messageClassifiersNative("opencode", "Internal error: Invalid input")?.refusedOpenCodeInput === true &&
      messageClassifiersNative("antigravity", "no renderable messages")?.clearedAntigravity === true &&
      messageClassifiersNative("mistral", "A turn is already running")?.stuckAcp === true &&
      messageClassifiersNative("codex", "session_turn_limit_exceeded")?.sessionTurnLimit === true &&
      messageClassifiersNative("codex", "failed to read request body (400)")?.unreadBody === true,
  });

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
