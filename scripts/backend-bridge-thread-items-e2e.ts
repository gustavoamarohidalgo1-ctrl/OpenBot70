import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  isArchivedThreadError,
  isClaudeContextOverflow,
  isCodexCompactionRefusal,
  isCodexContextOverflow,
  isCodexLiveSearchFallback,
  isCodexMissingRollout,
  isCodexRolloutPending,
  isCodexThreadInUse,
  isCodexTurnNotRunning,
  isDynamicToolCall,
  isMissingProviderSessionError,
  isNonActionableCodexWarning,
  isPiContextOverflow,
  isRejectedAntigravityRequest,
  isShellCommand,
  isToolItem,
  isUnreadableAntigravityHistory,
  mayNotFitWindow,
  messageRecipients,
  openBotTool,
  openCodeCompactionFailure,
  refusedSessionFailure,
  refusedSessionFailureDecision,
  reportedError,
  resultParts,
  threadStartFailure,
  toolActivity,
  toolCallName,
  toolEvidence,
  toolFailed,
  toolProgressFields,
  toolProgressText,
  toolTraceDetail,
  toolUsage,
  toThreadItem,
} from "../src/backend/agent/thread-items";
import { MissingClaudeSessionError, MissingPiSessionError } from "../src/backend/agent-client";
import { AppServerError } from "../src/backend/codex-app-server-error";

const out = join(import.meta.dirname, "..", ".openbot-build", "backend-bridge-thread-items-e2e");
mkdirSync(out, { recursive: true });

const cases: string[] = [];
const app = (message: string, code: number) => new AppServerError(message, code);

assert.equal(isNonActionableCodexWarning("Skill descriptions were shortened to fit the prompt"), true);
assert.equal(
  isCodexLiveSearchFallback(
    "Configured value for `web_search_mode` is disallowed by requirements; falling back to required value Live.",
  ),
  true,
);
assert.equal(isArchivedThreadError(app("thread is archived now", -32600)), true);
assert.equal(
  isCodexMissingRollout(app("invalid paginated history lineage for abc: missing source rollout", -32600)),
  true,
);
assert.equal(isCodexRolloutPending(app("thread x is not materialized yet", -32600)), true);
assert.equal(isCodexTurnNotRunning(app("thread not found: abc", -32600)), true);
assert.equal(
  isCodexCompactionRefusal(app("failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact }", -32603)),
  true,
);
assert.equal(isCodexThreadInUse(app("thread already has an active writer", -32600)), true);
assert.equal(isCodexContextOverflow("codex", "context window exceeded", "contextWindowExceeded"), true);
assert.equal(isClaudeContextOverflow("claude", "Prompt is too long"), true);
assert.equal(isPiContextOverflow("pi", "context length exceeded"), true);
cases.push("codex-verdicts");

const refusedSwitch = new Error("429 Rate limit · model not changed");
assert.deepEqual(threadStartFailure(refusedSwitch, "claude"), { compactionRefusal: false, missingSession: false });
assert.deepEqual(threadStartFailure(new MissingClaudeSessionError("sesión"), "claude"), {
  compactionRefusal: false,
  missingSession: true,
});
assert.deepEqual(
  threadStartFailure(
    app("failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact } · 例", -32603),
    "codex",
  ),
  { compactionRefusal: true, missingSession: false },
);
assert.equal(isCodexThreadInUse(app("sesión already has an active writer", -32600)), true);
assert.notEqual(refusedSessionFailure("codex", "例 · text content blocks must be non-empty"), null);
cases.push("provider-errors-with-unicode");

assert.equal(isRejectedAntigravityRequest("antigravity", "Request contains an invalid argument"), true);
assert.equal(isUnreadableAntigravityHistory("antigravity", "contains invalid UTF-8"), true);
assert.equal(isRejectedAntigravityRequest("mistral", "Request contains an invalid argument"), false);
cases.push("antigravity");

assert.equal(mayNotFitWindow({ contextWindow: 1_000, localServer: false }), true);
assert.ok(openCodeCompactionFailure({ contextWindow: 1_000, localServer: false }).length > 0);
assert.equal(
  isDynamicToolCall({ threadId: "t", turnId: "u", callId: "c", namespace: null, tool: "read", arguments: {} }),
  true,
);
assert.deepEqual(toThreadItem({ type: "agentMessage", text: "hi" }), { type: "agentMessage", text: "hi" });
cases.push("tool-item");

assert.equal(isMissingProviderSessionError(new MissingClaudeSessionError("t1"), "claude"), true);
assert.equal(isMissingProviderSessionError(new MissingPiSessionError(), "pi"), true);
assert.equal(isMissingProviderSessionError(app("thread not found: abc", -32600), "codex"), true);
assert.equal(isMissingProviderSessionError(new Error("unrelated failure"), "pi"), false);
cases.push("missing-session");

assert.notEqual(refusedSessionFailure("codex", "text content blocks must be non-empty"), null);
assert.notEqual(refusedSessionFailureDecision("codex", "text content blocks must be non-empty"), null);
assert.equal(refusedSessionFailure("codex", "Conversation ready"), null);
cases.push("refusal");

assert.deepEqual(resultParts({ text: "  hello  ", error: " boom " }, 0), ["boom"]);
assert.equal(reportedError("plain text"), "plain text");
assert.equal(reportedError('{"error":"boom"}'), '{"error":"boom"}');
cases.push("result-text");

const command = { type: "commandExecution", status: "failed", command: "ls", cwd: "/tmp" } as const;
assert.deepEqual(toolUsage(command), { kind: "command", failed: true });
assert.equal(toolFailed(command), true);
assert.equal(toolFailed({ type: "commandExecution", exitCode: "1" }), false);
assert.equal(toolFailed({ type: "commandExecution", exitCode: 1 }), true);
assert.equal(isToolItem({ type: "caféToolCall" }), true);
assert.equal(isToolItem(command), true);
assert.equal(isShellCommand(command), true);
assert.ok((toolEvidence(command)?.length ?? 0) > 0);
assert.equal(toolCallName({ type: "toolCall", name: "mcp__srv__read_file" }), "srv.read_file");
const sendItem = {
  type: "dynamicToolCall",
  namespace: "openbot",
  tool: "send_message",
  arguments: { recipientAgentIds: ["a1", "b2"] },
} as const;
assert.equal(openBotTool(sendItem), "send_message");
assert.deepEqual(messageRecipients(sendItem), []);
assert.deepEqual(toolTraceDetail(sendItem), { command: null, recipientAgentIds: ["a1", "b2"] });
const fullId = "🚀".repeat(INPUT_LIMITS.identifier / 2);
assert.deepEqual(
  toolTraceDetail({ ...sendItem, arguments: { recipientAgentIds: ["🚀-1", fullId, `${fullId}x`] } }).recipientAgentIds,
  ["🚀-1", fullId],
);
const progress = toolProgressFields(sendItem, false);
assert.equal(progress.openBot, "send_message");
assert.equal(progress.isToolItem, true);
assert.notEqual(toolProgressText(sendItem, false), null);
assert.equal(toolActivity(sendItem, false), "delegating");
const browser = { type: "dynamicToolCall", namespace: "openbot_browser", tool: "navigate" } as const;
assert.equal(toolActivity(browser, false), "browsing");
cases.push("tool-helpers");
writeFileSync(join(out, "report.json"), `${JSON.stringify({ ok: true, cases }, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ ok: true, cases })}\n`);
