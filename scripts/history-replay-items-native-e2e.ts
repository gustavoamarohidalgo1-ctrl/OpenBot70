import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";

function acpChunkFailureDecision(input: {
  textEmpty: boolean;
  answerOptional: boolean;
  isNoise: boolean;
  isSignInLost: boolean;
  isPlanUsedUp: boolean;
  isConnectionLost: boolean;
  isEmptyReply: boolean;
  quota: string | null;
}): { action: string; quota: string | null } {
  const native = historyReplayItemsOps.acpChunkFailureAllNative({ ...input });
  if (native !== undefined && typeof native.action === "string") {
    return { action: native.action, quota: input.quota };
  }
  const action = input.isNoise
    ? "ignore"
    : input.isSignInLost
      ? "signInLost"
      : input.isPlanUsedUp
        ? "planUsedUp"
        : input.isConnectionLost
          ? "connectionLost"
          : input.textEmpty && input.isEmptyReply
            ? input.answerOptional
              ? "ignore"
              : "emptyReply"
            : input.quota !== null
              ? "quota"
              : "continue";
  return { action, quota: input.quota };
}

import type { HistoryUpdateDecision, HistoryUpdateDecisionInput } from "../src/backend/acp-client";
import {
  operations as historyReplayItemsOps,
  historyUpdateItemsAllNative,
} from "../src/backend/history-replay-items-native";
import type { ThreadItem } from "../src/backend/protocol";

function historyUpdateItemsDecision(input: HistoryUpdateDecisionInput): HistoryUpdateDecision {
  const nativeInput: DynamicRecord = JSON.parse(JSON.stringify(input));
  const native = historyUpdateItemsAllNative(nativeInput);
  if (native !== undefined) {
    const action = native.action;
    if (action === "ignore" || action === "abort") {
      return { action, flushFirst: native.flushFirst === true };
    }
    if (action === "set" && isDynamicRecord(native.item) && typeof native.item.id === "string") {
      const parsed: ThreadItem = JSON.parse(JSON.stringify(native.item));
      return {
        action: "set",
        flushFirst: native.flushFirst === true,
        item: parsed,
        ...("setUserItemId" in native
          ? { setUserItemId: typeof native.setUserItemId === "string" ? native.setUserItemId : null }
          : {}),
        ...("setAgentItemId" in native
          ? { setAgentItemId: typeof native.setAgentItemId === "string" ? native.setAgentItemId : null }
          : {}),
        ...(typeof native.flushItemId === "string" ? { flushItemId: native.flushItemId } : {}),
      };
    }
  }
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "history-replay-items-native-e2e");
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
  process.env.OPENBOT_HISTORY_REPLAY_ITEMS_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_HISTORY_REPLAY_ITEMS_DISABLED;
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

function baseInput(
  overrides: Partial<Parameters<typeof historyUpdateItemsDecision>[0]>,
): Parameters<typeof historyUpdateItemsDecision>[0] {
  const base: Parameters<typeof historyUpdateItemsDecision>[0] = {
    itemsNone: false,
    sessionUpdate: "agent_message_chunk",
    contentType: "text",
    effectiveText: " world",
    hasTurnContextBlock: false,
    currentTurnId: "turn1",
    currentUserItemId: null,
    currentAgentItemId: "turn1:agent_message_chunk",
    messageId: null,
    chunkPrevious: { id: "turn1:agent_message_chunk", type: "agentMessage", phase: "final_answer", text: "hello" },
    thoughtPrevious: null,
    toolPrevious: null,
    itemsSize: 1,
    stopped: false,
    error: false,
    queueLimit: 256,
    toolCallId: null,
    updateName: null,
    updateTitle: null,
    updateKind: null,
    updateStatus: null,
    hasRawInput: false,
    rawInput: null,
    hasRawOutput: false,
    rawOutput: null,
  };
  return { ...base, ...overrides };
}

const chunkInput = baseInput({});
const toolInput = baseInput({
  sessionUpdate: "tool_call_update",
  contentType: null,
  effectiveText: null,
  toolCallId: "tc1",
  updateName: "run",
  updateKind: "execute",
  updateStatus: "completed",
  hasRawInput: true,
  rawInput: { command: "ls" },
  hasRawOutput: true,
  rawOutput: { ok: true },
  chunkPrevious: null,
});
const abortInput = baseInput({
  chunkPrevious: null,
  currentAgentItemId: null,
  itemsSize: 256,
});
const thoughtInput = baseInput({
  sessionUpdate: "agent_thought_chunk",
  effectiveText: "thinking",
  chunkPrevious: null,
  thoughtPrevious: { id: "turn1:thought", type: "agentMessage", phase: "commentary", text: "a" },
});

const failureInput: Parameters<typeof acpChunkFailureDecision>[0] = {
  textEmpty: true,
  answerOptional: false,
  isNoise: false,
  isSignInLost: false,
  isPlanUsedUp: false,
  isConnectionLost: false,
  isEmptyReply: true,
  quota: null,
};

const cases: Case[] = [
  {
    name: "chunk-append",
    run: () => historyUpdateItemsDecision(chunkInput),
    native: () => historyUpdateItemsAllNative(JSON.parse(JSON.stringify(chunkInput))),
  },
  {
    name: "tool-completed",
    run: () => historyUpdateItemsDecision(toolInput),
    native: () => historyUpdateItemsAllNative(JSON.parse(JSON.stringify(toolInput))),
  },
  {
    name: "abort-limit",
    run: () => historyUpdateItemsDecision(abortInput),
    native: () => historyUpdateItemsAllNative(JSON.parse(JSON.stringify(abortInput))),
  },
  {
    name: "thought",
    run: () => historyUpdateItemsDecision(thoughtInput),
    native: () => historyUpdateItemsAllNative(JSON.parse(JSON.stringify(thoughtInput))),
  },
  {
    name: "chunk-failure-empty",
    run: () => acpChunkFailureDecision(failureInput),
    native: () => {
      const native = historyReplayItemsOps.acpChunkFailureAllNative(JSON.parse(JSON.stringify(failureInput)));
      return native === undefined ? undefined : { action: native.action, quota: failureInput.quota };
    },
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
  throw new Error(
    `${report.failed} history-replay-items-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
