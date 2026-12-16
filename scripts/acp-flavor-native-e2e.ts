import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type PromptResponse, RequestError } from "@agentclientprotocol/sdk";
import {
  type AcpFlavor,
  CLINE_ACP_FLAVOR,
  COPILOT_ACP_FLAVOR,
  CURSOR_ACP_FLAVOR,
  customAgentFlavor,
  DEVIN_ACP_FLAVOR,
  GROK_ACP_FLAVOR,
  HERMES_ACP_FLAVOR,
  KIMI_ACP_FLAVOR,
  MISTRAL_ACP_FLAVOR,
  shownFailureDetail,
} from "../src/backend/acp-flavor";
import { errorPredicateNative } from "../src/backend/acp-flavor-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-flavor-native-e2e");

function libraryFile(): "openbot_acp_flavor.dll" | "libopenbot_acp_flavor.dylib" | "libopenbot_acp_flavor.so" {
  if (process.platform === "win32") return "openbot_acp_flavor.dll";
  if (process.platform === "darwin") return "libopenbot_acp_flavor.dylib";
  return "libopenbot_acp_flavor.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Outcome = { readonly value: unknown } | { readonly error: string };

function outcome(run: () => unknown): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

function err(code: number, message: string, data?: unknown): RequestError {
  return new RequestError(code, message, data);
}

function turnFailure(flavor: AcpFlavor, error: unknown, detail: string, answer: string): string {
  return (
    flavor.turnFailure?.(
      error,
      detail,
      (text) => text,
      () => undefined,
      null,
      null,
      false,
      () => false,
      "Label",
      () => null,
      () => false,
      answer,
    ) ?? "NO_FLAVOR"
  );
}

const CASES: readonly DecodeCase[] = [
  {
    name: "cline-not-found-hit",
    run: () =>
      outcome(() => CLINE_ACP_FLAVOR.sessionNotFound?.(err(-32603, "x", { details: "session not found: s1" }), "s1")),
  },
  {
    name: "cline-not-found-miss",
    run: () => outcome(() => CLINE_ACP_FLAVOR.sessionNotFound?.(err(-32603, "x", { details: "other" }), "s1")),
  },
  {
    name: "cline-not-found-other-code",
    run: () => outcome(() => CLINE_ACP_FLAVOR.sessionNotFound?.(err(-32600, "x"), "s1")),
  },
  {
    name: "cursor-not-found",
    run: () =>
      outcome(() => CURSOR_ACP_FLAVOR.sessionNotFound?.(err(-32602, "x", { message: 'Session "s9" not found' }), "s9")),
  },
  {
    name: "cursor-signin",
    run: () =>
      outcome(() =>
        CURSOR_ACP_FLAVOR.signInUnusable?.(err(-32603, "x", { message: "Failed to initialize session services" })),
      ),
  },
  {
    name: "cursor-turn-failure-stream",
    run: () =>
      outcome(() =>
        turnFailure(CURSOR_ACP_FLAVOR, err(-32603, "RetriableError: [unavailable] boom"), "detail-text", ""),
      ),
  },
  {
    name: "cursor-turn-failure-plain",
    run: () => outcome(() => turnFailure(CURSOR_ACP_FLAVOR, new Error("plain"), "detail-text", "")),
  },
  {
    name: "cursor-failure-cause",
    run: () => outcome(() => CURSOR_ACP_FLAVOR.failureCause?.(err(-32603, "RetriableError: [aborted] x"), "", null)),
  },
  {
    name: "kimi-not-found-by-session-id-field",
    run: () => outcome(() => KIMI_ACP_FLAVOR.sessionNotFound?.(err(-32602, "x", { sessionId: "s7" }), "s7")),
  },
  {
    name: "kimi-not-found-by-session-id-text",
    run: () =>
      outcome(() => KIMI_ACP_FLAVOR.sessionNotFound?.(err(-32602, "x", { session_id: "Session not found" }), "zzz")),
  },
  {
    name: "kimi-model-unsaved",
    run: () =>
      outcome(() =>
        KIMI_ACP_FLAVOR.modelSetUnsaved?.(err(-32603, "x", { details: "cannot write config.toml please" })),
      ),
  },
  {
    name: "kimi-stale",
    run: () => outcome(() => KIMI_ACP_FLAVOR.staleSession?.(err(-32600, "x", { code: "session.stale" }))),
  },
  {
    name: "kimi-unknown-restore",
    run: () =>
      outcome(() =>
        KIMI_ACP_FLAVOR.restoreFailure?.(err(-32602, "Unknown sessionId abc", { sessionId: "s1" }), "load"),
      ),
  },
  {
    name: "devin-not-found",
    run: () =>
      outcome(() =>
        DEVIN_ACP_FLAVOR.sessionNotFound?.(err(-32016, "x", { "cognition.ai/errorKind": "session_not_found" }), "s1"),
      ),
  },
  {
    name: "mistral-not-found",
    run: () => outcome(() => MISTRAL_ACP_FLAVOR.sessionNotFound?.(err(-32602, "x", { session_id: "s3" }), "s3")),
  },
  {
    name: "mistral-config-unsaved",
    run: () => outcome(() => MISTRAL_ACP_FLAVOR.configSetUnsaved?.(err(-32602, "cannot write config file now"))),
  },
  {
    name: "copilot-reply-error",
    run: () =>
      outcome(() =>
        COPILOT_ACP_FLAVOR.replyEvent?.("github.com/copilot/sessionEvent", {
          sessionId: "s1",
          type: "session.error",
          data: { message: "boom" },
        }),
      ),
  },
  {
    name: "copilot-reply-retry-info",
    run: () =>
      outcome(() =>
        COPILOT_ACP_FLAVOR.replyEvent?.("_github.com/copilot/sessionEvent", {
          sessionId: "s1",
          type: "session.info",
          data: { message: "retrying", infoType: "model_retry" },
        }),
      ),
  },
  {
    name: "copilot-reply-agent-id-skipped",
    run: () =>
      outcome(() =>
        COPILOT_ACP_FLAVOR.replyEvent?.("github.com/copilot/sessionEvent", {
          sessionId: "s1",
          type: "session.error",
          data: { message: "boom" },
          agentId: "sub",
        }),
      ),
  },
  {
    name: "copilot-turn-failure-quota",
    run: () => outcome(() => turnFailure(COPILOT_ACP_FLAVOR, new Error("x"), "Add a payment method to continue.", "")),
  },
  {
    name: "copilot-turn-failure-thinking",
    run: () =>
      outcome(() =>
        turnFailure(COPILOT_ACP_FLAVOR, new Error("x"), '"thinking.type.enabled" is not supported for this model', ""),
      ),
  },
  {
    name: "copilot-failure-cause",
    run: () =>
      outcome(() =>
        COPILOT_ACP_FLAVOR.failureCause?.(new Error("you have exceeded your monthly quota today"), "", null),
      ),
  },
  {
    name: "copilot-signin-unusable",
    run: () =>
      outcome(() => COPILOT_ACP_FLAVOR.signInUnusable?.(err(-32603, "not authorized to use this Copilot feature"))),
  },
  {
    name: "grok-mcp-failure-detail",
    run: () =>
      outcome(() =>
        GROK_ACP_FLAVOR.mcpServerFailure?.("x.ai/mcp/server_status", {
          status: "unavailable",
          reason: "handshake_failed",
          sessionId: "s1",
          name: "srv",
          detail: "  connection refused  ",
        }),
      ),
  },
  {
    name: "grok-mcp-failure-no-detail",
    run: () =>
      outcome(() =>
        GROK_ACP_FLAVOR.mcpServerFailure?.("x.ai/mcp/server_status", {
          status: "unavailable",
          reason: "handshake_failed",
          sessionId: "s1",
          name: "srv",
          detail: "   ",
        }),
      ),
  },
  {
    name: "grok-retry-notice-http",
    run: () =>
      outcome(() =>
        GROK_ACP_FLAVOR.retryNotice?.("_x.ai/session_notification", {
          sessionId: "s1",
          update: { sessionUpdate: "retry_state", type: "retrying", error_type: "http", attempt: 2, max_retries: 5 },
        }),
      ),
  },
  {
    name: "grok-retry-notice-api",
    run: () =>
      outcome(() =>
        GROK_ACP_FLAVOR.retryNotice?.("x.ai/session_notification", {
          sessionId: "s1",
          update: { sessionUpdate: "retry_state", type: "retrying", error_type: "api", attempt: 1, max_retries: 3 },
        }),
      ),
  },
  {
    name: "grok-retry-notice-unknown-type",
    run: () =>
      outcome(() =>
        GROK_ACP_FLAVOR.retryNotice?.("x.ai/session_notification", {
          sessionId: "s1",
          update: { sessionUpdate: "retry_state", type: "retrying", error_type: "weird", attempt: 1, max_retries: 3 },
        }),
      ),
  },
  {
    name: "grok-compaction-running",
    run: () =>
      outcome(() =>
        GROK_ACP_FLAVOR.compactionNotice?.("x.ai/session_notification", {
          sessionId: "s1",
          update: { sessionUpdate: "auto_compact_started" },
        }),
      ),
  },
  {
    name: "grok-compaction-cancelled",
    run: () =>
      outcome(() =>
        GROK_ACP_FLAVOR.compactionNotice?.("x.ai/session_notification", {
          sessionId: "s1",
          update: { sessionUpdate: "auto_compact_cancelled" },
        }),
      ),
  },
  {
    name: "grok-turn-failure-non-sdk",
    run: () => outcome(() => turnFailure(GROK_ACP_FLAVOR, new Error("x"), "some detail", "")),
  },
  {
    name: "grok-plan-reply-approved",
    run: () =>
      outcome(() => GROK_ACP_FLAVOR.planApproval?.reply([{ id: "q", question: "Plan?" }], { q: ["Approve plan"] })),
  },
  {
    name: "grok-plan-reply-changes",
    run: () =>
      outcome(() =>
        GROK_ACP_FLAVOR.planApproval?.reply([{ id: "q", question: "Plan?" }], { q: ["Please change step 2"] }),
      ),
  },
  {
    name: "grok-plan-reply-missing",
    run: () => outcome(() => GROK_ACP_FLAVOR.planApproval?.reply([{ id: "q", question: "Plan?" }], {})),
  },
  {
    name: "vibe-retry-connection",
    run: () =>
      outcome(() => MISTRAL_ACP_FLAVOR.retryNotice?.("session/retrying", { sessionId: "s1", category: "connection" })),
  },
  {
    name: "vibe-retry-other-category",
    run: () =>
      outcome(() => MISTRAL_ACP_FLAVOR.retryNotice?.("_session/retrying", { sessionId: "s1", category: "busy" })),
  },
  {
    name: "hermes-gateway-lost",
    run: () =>
      outcome(() =>
        HERMES_ACP_FLAVOR.lostServerUntilRestart?.(err(-32603, "x", { details: "Gateway disconnected now" })),
      ),
  },
  {
    name: "hermes-gateway-boundary",
    run: () =>
      outcome(() =>
        HERMES_ACP_FLAVOR.lostServerUntilRestart?.(err(-32603, "x", { details: "Gateway disconnectedness" })),
      ),
  },
  {
    name: "hermes-refusal",
    run: () => outcome(() => HERMES_ACP_FLAVOR.refusesUntilRestart?.(err(-32603, "x", { details: "invalid_params" }))),
  },
  {
    name: "hermes-busy",
    run: () => outcome(() => HERMES_ACP_FLAVOR.sessionBusy?.(err(-32603, "x", { details: "session_busy" }))),
  },
  {
    name: "hermes-revision-conflict",
    run: () => outcome(() => HERMES_ACP_FLAVOR.configConflict?.(err(-32603, "x", { details: "revision_conflict" }))),
  },
  {
    name: "hermes-model-unresolved",
    run: () =>
      outcome(() => HERMES_ACP_FLAVOR.listedModelRefused?.(err(-32603, "x", { details: "model_resolution_failed" }))),
  },
  {
    name: "hermes-not-found",
    run: () => outcome(() => HERMES_ACP_FLAVOR.sessionNotFound?.(err(-32603, "x", { details: "not_found" }), "s1")),
  },
  {
    name: "hermes-turn-failure-admitted",
    run: () =>
      outcome(() =>
        turnFailure(
          HERMES_ACP_FLAVOR,
          err(-32603, "x", { details: "admitted_turn_failed", message: "Provider said: quota hit" }),
          "detail",
          "",
        ),
      ),
  },
  {
    name: "hermes-turn-failure-admitted-no-reason",
    run: () =>
      outcome(() =>
        turnFailure(HERMES_ACP_FLAVOR, err(-32603, "x", { details: "admitted_turn_failed" }), "detail", "plain answer"),
      ),
  },
  {
    name: "hermes-turn-failure-gateway",
    run: () =>
      outcome(() =>
        turnFailure(HERMES_ACP_FLAVOR, err(-32603, "x", { details: "Gateway disconnected" }), "detail", ""),
      ),
  },
  {
    name: "hermes-failure-cause-billing",
    run: () =>
      outcome(() =>
        HERMES_ACP_FLAVOR.failureCause?.(
          err(-32603, "x", { details: "admitted_turn_failed", failure_reason: "billing" }),
          "",
          null,
        ),
      ),
  },
  {
    name: "hermes-failure-cause-unmapped",
    run: () =>
      outcome(() =>
        HERMES_ACP_FLAVOR.failureCause?.(
          err(-32603, "x", { details: "admitted_turn_failed", failure_reason: "mystery" }),
          "no said here",
          null,
        ),
      ),
  },
  {
    name: "hermes-failure-cause-not-admitted",
    run: () => outcome(() => HERMES_ACP_FLAVOR.failureCause?.(new Error("x"), "answer", null)),
  },
  {
    name: "shown-detail-short",
    run: () => outcome(() => shownFailureDetail("short text")),
  },
  {
    name: "shown-detail-exact-limit",
    run: () => outcome(() => shownFailureDetail("a".repeat(200))),
  },
  {
    name: "shown-detail-over-limit",
    run: () => outcome(() => shownFailureDetail("b".repeat(250))),
  },
  {
    name: "shown-detail-astral",
    run: () => outcome(() => shownFailureDetail("😀".repeat(201))),
  },
  {
    name: "custom-flavor-omp-command",
    run: () =>
      outcome(() =>
        customAgentFlavor("C:\\tools\\omp.exe").sessionNotFound?.(
          err(-32603, "x", { details: "ACP session not found: s1" }),
          "s1",
        ),
      ),
  },
  {
    name: "agy-usage-cached-sum",
    run: () =>
      outcome(() =>
        customAgentFlavor("agy.exe").promptUsage?.({
          stopReason: "end_turn",
          usage: { inputTokens: 10, cachedReadTokens: 2, cachedWriteTokens: 3, outputTokens: 5, totalTokens: 15 },
        } satisfies PromptResponse),
      ),
  },
  {
    name: "agy-usage-missing",
    run: () =>
      outcome(() => customAgentFlavor("agy").promptUsage?.({ stopReason: "end_turn" } satisfies PromptResponse)),
  },
  {
    name: "custom-flavor-hermes-limit",
    run: () => outcome(() => customAgentFlavor("hermes").mcpServerLimit ?? null),
  },
  {
    name: "custom-flavor-agy-hidden-tools",
    run: () => outcome(() => customAgentFlavor("agy.exe").toolCallRunsHiddenMcpTools ?? null),
  },
  {
    name: "custom-still-active-message",
    run: () =>
      outcome(() =>
        customAgentFlavor("unknownagent").sessionStillActive?.(err(-32602, "the Session is Already Active now")),
      ),
  },
  {
    name: "custom-still-active-refused",
    run: () =>
      outcome(() =>
        customAgentFlavor("unknownagent").sessionStillActive?.(err(-32901, "x", { reason: "session_already_open" })),
      ),
  },
  {
    name: "custom-refusal-turn",
    run: () => outcome(() => turnFailure(customAgentFlavor("unknownagent"), "refusal", "detail-x", "")),
  },
  {
    name: "custom-refusal-cause",
    run: () => outcome(() => customAgentFlavor("unknownagent").failureCause?.("refusal", "", null)),
  },
  {
    name: "custom-empty-answer-failure",
    run: () =>
      outcome(() =>
        customAgentFlavor("omp").emptyAnswerFailure?.(
          { reasoned: false, answered: false, showedPlanOrCompaction: false },
          "OmpLabel",
        ),
      ),
  },
  {
    name: "kimi-task-starts",
    run: () => outcome(() => KIMI_ACP_FLAVOR.unsentTaskTurns?.startsTask("42:call", { run_in_background: true })),
  },
  {
    name: "kimi-task-starts-task-id",
    run: () => outcome(() => KIMI_ACP_FLAVOR.unsentTaskTurns?.startsTask("7:call", { task_id: "t1" })),
  },
  {
    name: "kimi-task-key",
    run: () => outcome(() => KIMI_ACP_FLAVOR.unsentTaskTurns?.toolCallKey("42:call")),
  },
  {
    name: "kimi-task-key-plain",
    run: () => outcome(() => KIMI_ACP_FLAVOR.unsentTaskTurns?.toolCallKey("call")),
  },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_ACP_FLAVOR_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_ACP_FLAVOR_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_ACP_FLAVOR_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_ACP_FLAVOR_DISABLED;
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_ACP_FLAVOR_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `acp flavor library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  let directPass = errorPredicateNative("hermesBusy", err(-32603, "x", { details: "session_busy" })) === true;
  process.env.OPENBOT_ACP_FLAVOR_DISABLED = "1";
  directPass = directPass && errorPredicateNative("hermesBusy", err(-32603, "x")) === undefined;
  delete process.env.OPENBOT_ACP_FLAVOR_DISABLED;
  results.push({ name: "direct-native-and-disabled", pass: directPass });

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
