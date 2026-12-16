import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { claudeBridgedToolName } from "../src/backend/agent/tool-catalog";
import {
  type ClaudeSessionMessage,
  claudeDerivedTurnId,
  claudeTaskTurnId,
  claudeWakeTurnId,
  decodeTranscriptRow,
  messageToolResults,
  parseRecord,
  stringOrNull,
} from "../src/backend/claude-history";
import {
  callNative,
  operations as claudeHistoryOps,
  decodeClaudeTurnMetadataNative,
  decodeClaudeTurnRowNative,
  sessionHistoryNative,
  timestampSecondsNative,
} from "../src/backend/claude-history-native";
import { turnStartedAtNative } from "../src/backend/claude-turn-started-native";
import {
  isClaudeCompactionSummary,
  isClaudeInterruptMarker,
  isClaudeLocalCommand,
  isClaudeTaskNotification,
} from "../src/backend/conversation-snapshots";
import type { NativeRecord } from "../src/backend/native-protocol";
import { getString, isRecord } from "../src/backend/protocol";
import type { ProviderHistoryFragment } from "../src/backend/provider-history";

function messageThinking(message: unknown): string {
  const native = claudeHistoryOps.messageThinkingNative(message);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function messageHasToolResult(message: unknown): boolean {
  const native = claudeHistoryOps.messageHasToolResultNative(message);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function claudeMessageFromParsed(parsed: ParsedRecord, rowSessionId: string | null): ClaudeSessionMessage | null {
  const native = callNative.decode("claudeMessageNative", { op: "claudeMessage", parsed, rowSessionId });
  if (native === undefined) throw new Error("Native operation is unavailable.");
  if (native === null) return null;
  return { ...native, message: native.message };
}
function decodeTurnRow(raw: unknown): { seq: number; uuid: string; timestamp: string | null } {
  const native = decodeClaudeTurnRowNative(raw);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}
function isClaudeNoResponsePlaceholder(message: unknown): boolean {
  const native = claudeHistoryOps.isClaudeNoResponsePlaceholderNative(message, CLAUDE_NO_RESPONSE_TEXT);

  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
const CLAUDE_NO_RESPONSE_TEXT = "No response requested.";
function messageText(message: unknown): string {
  const native = claudeHistoryOps.messageTextNative(message, []);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function messageToolCalls(message: unknown): Array<{ id: string; name: string }> {
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isRecord).flatMap((block) => {
    const id = getString(block, "id");
    const name = getString(block, "name");
    return block.type === "tool_use" && id && name ? [{ id, name: claudeBridgedToolName(name, block.input) }] : [];
  });
}
type ParsedRecord = NativeRecord<"ParsedRecord">;
function decodeTurnMetadata(raw: unknown) {
  const native = decodeClaudeTurnMetadataNative(raw);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}
function sanitizeProjectPath(path: string): string {
  return claudeHistoryOps.sanitizeProjectPathNative(path) ?? path.replace(/[^a-zA-Z0-9]/g, "-");
}
function textBeforeThinking(message: unknown): string {
  const native = claudeHistoryOps.textBeforeThinkingNative(message);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function turnStartedAt(timestamp: string | null | undefined, sequence: number): number {
  const seconds = timestampSeconds(timestamp) ?? null;
  return turnStartedAtNative(seconds, sequence) ?? seconds ?? sequence;
}
function timestampSeconds(value: string | null | undefined): number | undefined {
  const native = timestampSecondsNative(value);
  if (native !== undefined) return native ?? undefined;
  throw new Error("Native operation is unavailable.");
}

function historyFragments(messages: readonly ClaudeSessionMessage[], includeItems: boolean): ProviderHistoryFragment[] {
  const native = claudeHistoryOps.historyFragmentsNative(
    messages.map((message, messageIndex) => {
      const text = messageText(message.message);
      const thinking = messageThinking(message.message);
      return {
        type: message.type,
        uuid: message.uuid,
        startedAt: turnStartedAt(message.timestamp, messageIndex),
        text,
        thinking,
        beforeThinking: thinking ? textBeforeThinking(message.message) : "",
        endsStep: messageToolCalls(message.message).length > 0,
        isPlaceholder: isClaudeNoResponsePlaceholder(message.message),
        isCompaction: isClaudeCompactionSummary(text),
        isInterrupt: isClaudeInterruptMarker(text),
        isTaskNotification: isClaudeTaskNotification(text),
        isLocalCommand: isClaudeLocalCommand(text),
      };
    }),
    includeItems,
  );
  if (!native) throw new Error("Native operation is unavailable.");
  const fromSession = sessionHistoryNative(messages, includeItems, CLAUDE_NO_RESPONSE_TEXT);
  assert.deepStrictEqual(fromSession, native);
  return native;
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-history-native-e2e");

function libraryFile():
  | "openbot_claude_history.dll"
  | "libopenbot_claude_history.dylib"
  | "libopenbot_claude_history.so" {
  if (process.platform === "win32") return "openbot_claude_history.dll";
  if (process.platform === "darwin") return "libopenbot_claude_history.dylib";
  return "libopenbot_claude_history.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Decoded =
  | ReturnType<typeof claudeDerivedTurnId>
  | ReturnType<typeof isClaudeNoResponsePlaceholder>
  | ReturnType<typeof decodeTurnRow>
  | ReturnType<typeof decodeTurnMetadata>
  | ReturnType<typeof decodeTranscriptRow>
  | ReturnType<typeof parseRecord>
  | ReturnType<typeof sanitizeProjectPath>
  | ReturnType<typeof textBeforeThinking>
  | ReturnType<typeof messageThinking>
  | ReturnType<typeof messageHasToolResult>
  | ReturnType<typeof messageToolResults>
  | ReturnType<typeof timestampSeconds>
  | ReturnType<typeof turnStartedAt>
  | ReturnType<typeof stringOrNull>
  | ProviderHistoryFragment[]
  | ClaudeSessionMessage
  | null;

function sessionMessage(
  type: ClaudeSessionMessage["type"],
  uuid: string,
  content: unknown,
  extra: Partial<ClaudeSessionMessage> = {},
): ClaudeSessionMessage {
  return {
    type,
    uuid,
    session_id: "session-1",
    message: { role: type, content },
    parent_tool_use_id: null,
    parent_agent_id: null,
    ...extra,
  };
}
type Outcome = { readonly value: Decoded } | { readonly error: string };

function outcome(run: () => Decoded): Outcome {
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

const CASES: readonly DecodeCase[] = [
  { name: "derived-turn-id", run: () => outcome(() => claudeDerivedTurnId("seed-1")) },
  { name: "task-turn-id", run: () => outcome(() => claudeTaskTurnId("session-1", "task-1", "run-1")) },
  { name: "wake-turn-id", run: () => outcome(() => claudeWakeTurnId("session-1", "api-1")) },
  {
    name: "placeholder-true",
    run: () =>
      outcome(() =>
        isClaudeNoResponsePlaceholder({
          model: "<synthetic>",
          content: [{ type: "text", text: "No response requested." }],
        }),
      ),
  },
  {
    name: "placeholder-wrong-text",
    run: () =>
      outcome(() =>
        isClaudeNoResponsePlaceholder({
          model: "<synthetic>",
          content: [{ type: "text", text: "other" }],
        }),
      ),
  },
  {
    name: "placeholder-two-blocks",
    run: () =>
      outcome(() =>
        isClaudeNoResponsePlaceholder({
          model: "<synthetic>",
          content: [
            { type: "text", text: "No response requested." },
            { type: "text", text: "No response requested." },
          ],
        }),
      ),
  },
  {
    name: "turn-row-normal",
    run: () => outcome(() => decodeTurnRow({ seq: 3, uuid: "u1", timestamp: "2026-01-01T00:00:00.000Z" })),
  },
  {
    name: "turn-row-missing-throws",
    run: () => outcome(() => decodeTurnRow(undefined)),
  },
  {
    name: "turn-row-bad-seq-throws",
    run: () => outcome(() => decodeTurnRow({ seq: "3", uuid: "u1", timestamp: null })),
  },
  {
    name: "turn-metadata-normal",
    run: () =>
      outcome(() =>
        decodeTurnMetadata({
          turn_id: "turn-1",
          start_seq: 1,
          end_seq: 9,
          timestamp: null,
          final_answer_uuid: "u9",
        }),
      ),
  },
  {
    name: "transcript-row-normal",
    run: () =>
      outcome(() =>
        decodeTranscriptRow({
          seq: 1,
          uuid: "u1",
          type: "user",
          offset: 0,
          length: 42,
          session_id: "session-1",
        }),
      ),
  },
  {
    name: "transcript-row-bad-type-throws",
    run: () =>
      outcome(() =>
        decodeTranscriptRow({ seq: 1, uuid: "u1", type: "bogus", offset: 0, length: 42, session_id: null }),
      ),
  },
  {
    name: "parse-record-valid",
    run: () =>
      outcome(() =>
        parseRecord(
          JSON.stringify({
            uuid: "u1",
            type: "user",
            parentUuid: "u0",
            timestamp: "2026-01-01T08:00:00.000Z",
            message: { role: "user", content: "hi" },
          }),
        ),
      ),
  },
  { name: "parse-record-invalid-json", run: () => outcome(() => parseRecord("not json")) },
  {
    name: "parse-record-missing-uuid",
    run: () => outcome(() => parseRecord(JSON.stringify({ type: "user" }))),
  },
  {
    name: "parse-record-bad-type",
    run: () => outcome(() => parseRecord(JSON.stringify({ uuid: "u1", type: "bogus" }))),
  },
  {
    name: "sanitize-path",
    run: () => outcome(() => sanitizeProjectPath("/Users/test/.claude/projects/-Users-test")),
  },
  { name: "sanitize-astral", run: () => outcome(() => sanitizeProjectPath("a👍b")) },
  {
    name: "text-before-thinking",
    run: () =>
      outcome(() =>
        textBeforeThinking({
          content: [
            { type: "text", text: "hi" },
            { type: "thinking", thinking: "t" },
            { type: "text", text: "after" },
          ],
        }),
      ),
  },
  {
    name: "text-before-thinking-none",
    run: () => outcome(() => textBeforeThinking({ content: [{ type: "text", text: "hi" }] })),
  },
  {
    name: "message-thinking-two",
    run: () =>
      outcome(() =>
        messageThinking({
          content: [
            { type: "thinking", thinking: "one" },
            { type: "text", text: "hi" },
            { type: "thinking", thinking: "two" },
            { type: "thinking" },
          ],
        }),
      ),
  },
  {
    name: "has-tool-result-true",
    run: () => outcome(() => messageHasToolResult({ content: [{ type: "tool_result", tool_use_id: "t1" }] })),
  },
  {
    name: "has-tool-result-false",
    run: () => outcome(() => messageHasToolResult({ content: [{ type: "text", text: "hi" }] })),
  },
  {
    name: "tool-results-string-and-array",
    run: () =>
      outcome(() =>
        messageToolResults({
          content: [
            { type: "tool_result", tool_use_id: "t1", content: "done" },
            {
              type: "tool_result",
              tool_use_id: "t2",
              content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }],
            },
            { type: "tool_result", content: "no id" },
          ],
        }),
      ),
  },
  {
    name: "timestamp-iso-z",
    run: () => outcome(() => timestampSeconds("2026-01-01T08:00:00.000Z")),
  },
  { name: "timestamp-date-only", run: () => outcome(() => timestampSeconds("2026-01-01")) },
  { name: "timestamp-feb29-rollover", run: () => outcome(() => timestampSeconds("2026-02-29T00:00:00Z")) },
  { name: "timestamp-invalid", run: () => outcome(() => timestampSeconds("not-a-date")) },
  { name: "timestamp-null", run: () => outcome(() => timestampSeconds(null)) },
  {
    name: "turn-started-at-invalid",
    run: () => outcome(() => turnStartedAt("not-a-date", 42)),
  },
  {
    name: "turn-started-at-fallback",
    run: () => outcome(() => turnStartedAt(null, 42)),
  },
  { name: "string-or-null-string", run: () => outcome(() => stringOrNull("x")) },
  { name: "string-or-null-number", run: () => outcome(() => stringOrNull(5)) },
  { name: "string-or-null-undefined", run: () => outcome(() => stringOrNull(undefined)) },
  {
    name: "fragments-simple-turn",
    run: () =>
      outcome(() =>
        historyFragments(
          [
            sessionMessage("user", "u1", [{ type: "text", text: "hi" }], {
              timestamp: "2026-01-01T08:00:00.000Z",
            }),
            sessionMessage("assistant", "a1", [{ type: "text", text: "hello" }], {
              timestamp: "2026-01-01T08:01:00.000Z",
            }),
          ],
          true,
        ),
      ),
  },
  {
    name: "fragments-thinking-flow",
    run: () =>
      outcome(() =>
        historyFragments(
          [
            sessionMessage("user", "u1", [{ type: "text", text: "question" }]),
            sessionMessage("assistant", "a1", [
              { type: "text", text: "pre " },
              { type: "thinking", thinking: "hmm" },
              { type: "text", text: "answer" },
              { type: "tool_use", id: "t1", name: "search", input: {} },
            ]),
          ],
          true,
        ),
      ),
  },
  {
    name: "fragments-compaction-skip",
    run: () =>
      outcome(() =>
        historyFragments(
          [
            sessionMessage("user", "u1", [
              {
                type: "text",
                text: "This session is being continued from a previous conversation that ran out of context. Summary follows.",
              },
            ]),
            sessionMessage("assistant", "a1", [{ type: "text", text: "hidden" }]),
            sessionMessage("user", "u2", [{ type: "text", text: "new question" }]),
            sessionMessage("assistant", "a2", [{ type: "text", text: "visible" }]),
          ],
          true,
        ),
      ),
  },
  {
    name: "fragments-no-items",
    run: () =>
      outcome(() =>
        historyFragments(
          [
            sessionMessage("user", "u1", [{ type: "text", text: "hi" }]),
            sessionMessage("assistant", "a1", [{ type: "text", text: "hello" }]),
          ],
          false,
        ),
      ),
  },
  {
    name: "fragments-placeholder-skipped",
    run: () =>
      outcome(() =>
        historyFragments(
          [
            sessionMessage("user", "u1", [{ type: "text", text: "hi" }]),
            sessionMessage("assistant", "a1", [{ type: "text", text: "No response requested." }], {
              message: { model: "<synthetic>", content: [{ type: "text", text: "No response requested." }] },
            }),
          ],
          true,
        ),
      ),
  },
  {
    name: "message-from-parsed-normal",
    run: () =>
      outcome(() =>
        claudeMessageFromParsed(
          {
            uuid: "u1",
            type: "assistant",
            sessionId: "session-9",
            timestamp: "2026-01-01T08:00:00.000Z",
            message: { role: "assistant", content: "hi" },
          },
          null,
        ),
      ),
  },
  {
    name: "message-from-parsed-task-notification",
    run: () =>
      outcome(() =>
        claudeMessageFromParsed(
          {
            uuid: "u2",
            type: "user",
            timestamp: 123,
            origin: { kind: "task-notification", runId: "run-9" },
            message: { role: "user", content: "done" },
          },
          "row-session",
        ),
      ),
  },
  {
    name: "message-from-parsed-progress-null",
    run: () =>
      outcome(() =>
        claudeMessageFromParsed({ uuid: "u3", type: "progress", message: { role: "user", content: "x" } }, null),
      ),
  },
];

const unavailable = { error: "Native operation is unavailable." };
const userItem = (id: string, text: string) => ({
  id,
  type: "userMessage",
  clientId: id,
  content: [{ type: "text", text }],
});
const turn = (turnId: string, startedAt: number, items: ProviderHistoryFragment["items"]): Outcome => ({
  value: [{ turnId, startedAt, status: "completed", complete: true, items }],
});

const expected: Record<string, Outcome> = {
  "derived-turn-id": { value: "0eb02673-1d9e-83f8-b051-1f8c18daeb81" },
  "task-turn-id": { value: "cb0e8468-92c6-86c0-8f87-3a34b76d12ab" },
  "wake-turn-id": { value: "d32dbe9c-b2cd-8c7e-8460-593919d29300" },
  "placeholder-true": { value: true },
  "placeholder-wrong-text": { value: false },
  "placeholder-two-blocks": { value: false },
  "turn-row-normal": { value: { seq: 3, uuid: "u1", timestamp: "2026-01-01T00:00:00.000Z" } },
  "turn-row-missing-throws": unavailable,
  "turn-row-bad-seq-throws": unavailable,
  "turn-metadata-normal": {
    value: { turnId: "turn-1", startSeq: 1, endSeq: 9, timestamp: null, finalAnswerUuid: "u9" },
  },
  "transcript-row-normal": {
    value: { seq: 1, uuid: "u1", type: "user", offset: 0, length: 42, session_id: "session-1" },
  },
  "transcript-row-bad-type-throws": unavailable,
  "parse-record-valid": {
    value: {
      uuid: "u1",
      type: "user",
      parentUuid: "u0",
      timestamp: "2026-01-01T08:00:00.000Z",
      message: { role: "user", content: "hi" },
      parentToolUseId: undefined,
      parent_tool_use_id: undefined,
      parentAgentId: undefined,
      parent_agent_id: undefined,
      sessionId: undefined,
      session_id: undefined,
      isSidechain: undefined,
      isMeta: undefined,
      teamName: undefined,
      subtype: undefined,
      compactMetadata: undefined,
      origin: undefined,
    },
  },
  "parse-record-invalid-json": { value: null },
  "parse-record-missing-uuid": { value: null },
  "parse-record-bad-type": { value: null },
  "sanitize-path": { value: "-Users-test--claude-projects--Users-test" },
  "sanitize-astral": { value: "a--b" },
  "text-before-thinking": { value: "hi\n" },
  "text-before-thinking-none": { value: "" },
  "message-thinking-two": { value: "one\ntwo" },
  "has-tool-result-true": { value: true },
  "has-tool-result-false": { value: false },
  "tool-results-string-and-array": {
    value: [
      { id: "t1", text: "done" },
      { id: "t2", text: "a\nb" },
    ],
  },
  "timestamp-iso-z": { value: Date.UTC(2026, 0, 1, 8) / 1000 },
  "timestamp-date-only": { value: Date.UTC(2026, 0, 1) / 1000 },
  "timestamp-feb29-rollover": { value: Date.UTC(2026, 2, 1) / 1000 },
  "timestamp-invalid": unavailable,
  "timestamp-null": { value: undefined },
  "turn-started-at-invalid": unavailable,
  "turn-started-at-fallback": { value: 42 },
  "string-or-null-string": { value: "x" },
  "string-or-null-number": { value: null },
  "string-or-null-undefined": { value: null },
  "fragments-simple-turn": turn("u1", Date.UTC(2026, 0, 1, 8) / 1000, [
    userItem("u1", "hi"),
    { id: "a1", type: "agentMessage", text: "hello" },
  ]),
  "fragments-thinking-flow": turn("u1", 0, [
    userItem("u1", "question"),
    { id: "a1:narration", type: "agentMessage", phase: "commentary", text: "pre \n" },
    { id: "u1:reasoning", type: "agentMessage", phase: "commentary", text: "hmm" },
    { id: "a1", type: "agentMessage", phase: "commentary", text: "answer" },
  ]),
  "fragments-compaction-skip": turn("u2", 2, [
    userItem("u2", "new question"),
    { id: "a2", type: "agentMessage", text: "visible" },
  ]),
  "fragments-no-items": turn("u1", 0, []),
  "fragments-placeholder-skipped": turn("u1", 0, [userItem("u1", "hi")]),
  "message-from-parsed-normal": {
    value: sessionMessage("assistant", "u1", "hi", { session_id: "session-9", timestamp: "2026-01-01T08:00:00.000Z" }),
  },
  "message-from-parsed-task-notification": {
    value: sessionMessage("user", "u2", "done", { session_id: "row-session", timestamp: "123", task_run_id: "run-9" }),
  },
  "message-from-parsed-progress-null": { value: null },
};

function compare(entry: DecodeCase): void {
  const target = expected[entry.name];
  assert.ok(target, `Missing result for ${entry.name}`);
  const native = entry.run();
  process.env.OPENBOT_CLAUDE_HISTORY_DISABLED = "1";
  try {
    const disabled = entry.run();
    assert.deepStrictEqual(native, target);
    assert.deepStrictEqual(disabled, entry.name.startsWith("sanitize-") ? target : unavailable);
    results.push({ name: entry.name, pass: true });
  } catch {
    results.push({ name: entry.name, pass: false });
  } finally {
    delete process.env.OPENBOT_CLAUDE_HISTORY_DISABLED;
  }
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_CLAUDE_HISTORY_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `claude history library not found at ${libraryPath}`);

  delete process.env.OPENBOT_CLAUDE_HISTORY_DISABLED;
  for (const entry of CASES) compare(entry);

  let directPass = typeof claudeHistoryOps.claudeDerivedTurnIdNative("seed-1") === "string";
  process.env.OPENBOT_CLAUDE_HISTORY_DISABLED = "1";
  directPass = directPass && claudeHistoryOps.claudeDerivedTurnIdNative("seed-1") === undefined;
  delete process.env.OPENBOT_CLAUDE_HISTORY_DISABLED;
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
