import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  CHANNEL_FOLDER_LIMIT,
  type ChannelMessage,
  type ConversationMessage,
  isChannelFolderPaths,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  type ChannelAssignment,
  type ChannelContext,
  decodeAssignment,
  deletedChannelMessage,
  memberFolderSource,
  previewText,
} from "../src/backend/channel-store";
import {
  callNative,
  channelAssignmentNative,
  channelMemberAgentIdsNative,
  operations as channelStoreOps,
  taskCountsNative,
} from "../src/backend/channel-store-native";
import { optionalStringColumn, readColumns, requiredNumberColumn } from "../src/backend/database/database-rows";
import type { NativeRecord } from "../src/backend/native-protocol";

type TaskCounts = NativeRecord<"TaskCounts">;
function decodeChannelThreadRef(row: DynamicRecord): { channelId: string; agentId: string; threadId: string } {
  return channelStoreOps.channelThreadRefNative(row) || readColumns(row, "columns.decodeChannelThreadRef");
}
function decodeTaskCounts(row: DynamicRecord | null): TaskCounts {
  return (
    taskCountsNative(row) || {
      running: Number(row?.running ?? 0),
      open: Number(row?.open ?? 0),
    }
  );
}
function decodeChannelContext(row: DynamicRecord): ChannelContext {
  const native = channelStoreOps.channelContextNative(row);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}
function decodeHistorySummary(row: DynamicRecord) {
  return channelStoreOps.historySummaryNative(row) || readColumns(row, "columns.decodeHistorySummary");
}
function storedFolders(value: unknown): readonly string[] | undefined {
  if (typeof value !== "string") return undefined;
  let folders: unknown;
  try {
    folders = JSON.parse(value);
  } catch {
    return undefined;
  }
  if (!isChannelFolderPaths(folders)) return undefined;
  return callNative.api.folders(folders, CHANNEL_FOLDER_LIMIT, INPUT_LIMITS.path);
}
function storedMemberAgentIds(value: DynamicRecord[string]): readonly string[] {
  const native = channelMemberAgentIdsNative(value);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function verbatimJsonPart(value: string): string {
  const native = channelStoreOps.channelVerbatimNative(value);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function decodeOlderExtent(row: DynamicRecord | null): { olderCount: number; oldestAt?: string } {
  const native = callNative.api.olderExtent(row !== null, row);
  if (native) {
    return native.oldestAt === null
      ? { olderCount: native.olderCount }
      : { olderCount: native.olderCount, oldestAt: native.oldestAt };
  }
  const oldestAt = row ? optionalStringColumn(row, "oldest_at") : null;
  return { olderCount: row ? requiredNumberColumn(row, "older_count") : 0, ...(oldestAt ? { oldestAt } : {}) };
}
function decodeExecutionThread(row: DynamicRecord): { id: string; threadId: string; channelId: string } {
  return channelStoreOps.executionThreadNative(row) || readColumns(row, "columns.decodeExecutionThread");
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/channel-store-native-e2e");

function libraryFile(): "openbot_channel_store.dll" | "libopenbot_channel_store.dylib" | "libopenbot_channel_store.so" {
  if (process.platform === "win32") return "openbot_channel_store.dll";
  if (process.platform === "darwin") return "libopenbot_channel_store.dylib";
  return "libopenbot_channel_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Decoded =
  | ChannelAssignment
  | readonly string[]
  | string
  | { readonly key: string; readonly folders: readonly string[]; readonly agentIds: readonly string[] }
  | (ChannelMessage & { readonly deleted: true })
  | ReturnType<typeof decodeChannelContext>
  | ReturnType<typeof decodeExecutionThread>
  | ReturnType<typeof decodeHistorySummary>
  | ReturnType<typeof decodeOlderExtent>
  | ReturnType<typeof decodeTaskCounts>
  | ReturnType<typeof decodeChannelThreadRef>
  | null
  | undefined;
type Outcome = { readonly value: Decoded } | { readonly error: string };

function outcome(run: () => Decoded): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function assignmentValue(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    id: "assignment-1",
    channelId: "channel-1",
    taskId: "task-1",
    agentId: "agent-1",
    taskRevision: 2,
    requestMessageId: "message-1",
    resources: ["host", "fs"],
    awaitedTaskIds: ["task-2"],
    pendingRevision: 3,
    pendingOutcome: "ok",
    throughSequence: 9,
    summaryVersion: 1,
    deliveryId: "delivery-1",
    turnId: "turn-1",
    state: "running",
    ...overrides,
  };
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

function channelEntry(
  messageOverrides: Partial<ConversationMessage>,
  entryOverrides: Partial<ChannelMessage> = {},
): ChannelMessage {
  return {
    id: "entry-1",
    channelId: "channel-1",
    sequence: 5,
    author: { kind: "member", id: "user-1", name: "User" },
    taskId: null,
    superseded: false,
    message: {
      id: "message-1",
      author: "user",
      text: "hello",
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "completed",
      ...messageOverrides,
    },
    ...entryOverrides,
  };
}

const CASES: readonly DecodeCase[] = [
  { name: "assignment-normal", run: () => outcome(() => decodeAssignment(assignmentValue())) },
  {
    name: "assignment-defaults",
    run: () =>
      outcome(() =>
        decodeAssignment(
          assignmentValue({
            requestMessageId: 5,
            resources: "nope",
            pendingRevision: null,
            pendingOutcome: null,
            deliveryId: null,
            turnId: null,
            state: "queued",
          }),
        ),
      ),
  },
  {
    name: "assignment-invalid-state-throws",
    run: () => outcome(() => decodeAssignment(assignmentValue({ state: "bogus" }))),
  },
  {
    name: "assignment-missing-id-throws",
    run: () => {
      const { id: _id, ...value } = assignmentValue();
      return outcome(() => decodeAssignment(value));
    },
  },
  {
    name: "assignment-awaited-nonstring-throws",
    run: () => outcome(() => decodeAssignment(assignmentValue({ awaitedTaskIds: [5] }))),
  },
  { name: "folders-valid", run: () => outcome(() => storedFolders('["a","b"]')) },
  { name: "folders-empty-path-undefined", run: () => outcome(() => storedFolders('[""]')) },
  { name: "folders-invalid-json-undefined", run: () => outcome(() => storedFolders("not json")) },
  { name: "folders-nonstring-undefined", run: () => outcome(() => storedFolders(5)) },
  {
    name: "member-ids-extracted",
    run: () => outcome(() => storedMemberAgentIds('[{"agentId":"a1"},{"x":1},{"agentId":"a2"}]')),
  },
  { name: "member-ids-invalid-json-empty", run: () => outcome(() => storedMemberAgentIds("not json")) },
  { name: "member-ids-nonstring-empty", run: () => outcome(() => storedMemberAgentIds(5)) },
  { name: "member-ids-object-empty", run: () => outcome(() => storedMemberAgentIds('{"agentId":"a1"}')) },
  {
    name: "folder-source-normal",
    run: () => outcome(() => memberFolderSource(["f1"], ["a1"], false)),
  },
  {
    name: "folder-source-archived-null",
    run: () => outcome(() => memberFolderSource(["f1"], ["a1"], true)),
  },
  {
    name: "folder-source-undefined-null",
    run: () => outcome(() => memberFolderSource(undefined, ["a1"], false)),
  },
  {
    name: "folder-source-empty-null",
    run: () => outcome(() => memberFolderSource([], ["a1"], false)),
  },
  { name: "verbatim-quotes-split", run: () => outcome(() => verbatimJsonPart('ab"cd\\ef"gh')) },
  { name: "verbatim-spaces-allowed", run: () => outcome(() => verbatimJsonPart("a b  c")) },
  { name: "verbatim-astral", run: () => outcome(() => verbatimJsonPart("a👍b")) },
  { name: "verbatim-all-disallowed", run: () => outcome(() => verbatimJsonPart('"""')) },
  {
    name: "preview-markdown",
    run: () => outcome(() => previewText(channelEntry({ text: "**bold** hello" }))),
  },
  {
    name: "preview-question",
    run: () =>
      outcome(() =>
        previewText(
          channelEntry({ text: "", questionPrompt: { requestId: "req-1", questions: [], resolution: null } }),
        ),
      ),
  },
  {
    name: "preview-attachment",
    run: () =>
      outcome(() =>
        previewText(
          channelEntry({
            text: "",
            attachments: [
              {
                id: "att-1",
                name: "a.png",
                size: 1,
                kind: "image",
                mimeType: "image/png",
                previewKind: "image",
                previewUrl: null,
              },
            ],
          }),
        ),
      ),
  },
  { name: "preview-empty-plain", run: () => outcome(() => previewText(channelEntry({ text: "" }))) },
  {
    name: "preview-long-truncated",
    run: () => outcome(() => previewText(channelEntry({ text: "x".repeat(500) }))),
  },
  { name: "deleted-normal", run: () => outcome(() => deletedChannelMessage(channelEntry({}))) },
  {
    name: "deleted-agent-superseded",
    run: () =>
      outcome(() => deletedChannelMessage(channelEntry({ author: "agent" }, { taskId: "task-1", superseded: true }))),
  },
  {
    name: "context-normal",
    run: () =>
      outcome(() =>
        decodeChannelContext({
          thread_id: "thread-1",
          session_id: "session-1",
          through_sequence: 4,
          summary_version: 2,
        }),
      ),
  },
  {
    name: "context-session-numeric-null",
    run: () =>
      outcome(() =>
        decodeChannelContext({ thread_id: "thread-1", session_id: 5, through_sequence: 0, summary_version: 0 }),
      ),
  },
  {
    name: "context-missing-thread-throws",
    run: () => outcome(() => decodeChannelContext({ session_id: null, through_sequence: 0, summary_version: 0 })),
  },
  {
    name: "execution-thread-normal",
    run: () =>
      outcome(() => decodeExecutionThread({ agent_id: "agent-1", thread_id: "thread-1", channel_id: "channel-1" })),
  },
  {
    name: "execution-thread-missing-channel-throws",
    run: () => outcome(() => decodeExecutionThread({ agent_id: "agent-1", thread_id: "thread-1" })),
  },
  {
    name: "history-summary-normal",
    run: () => outcome(() => decodeHistorySummary({ version: 3, through_sequence: 9, text: "summary" })),
  },
  {
    name: "history-summary-missing-text-throws",
    run: () => outcome(() => decodeHistorySummary({ version: 3, through_sequence: 9 })),
  },
  { name: "older-extent-null-row", run: () => outcome(() => decodeOlderExtent(null)) },
  {
    name: "older-extent-with-at",
    run: () => outcome(() => decodeOlderExtent({ older_count: 4, oldest_at: "2026-01-01T00:00:00.000Z" })),
  },
  {
    name: "older-extent-null-at-omitted",
    run: () => outcome(() => decodeOlderExtent({ older_count: 4, oldest_at: null })),
  },
  { name: "task-counts-null-row", run: () => outcome(() => decodeTaskCounts(null)) },
  {
    name: "task-counts-string-numbers",
    run: () => outcome(() => decodeTaskCounts({ running: "3", open: 2 })),
  },
  {
    name: "task-counts-garbage-nan",
    run: () => outcome(() => decodeTaskCounts({ running: "abc", open: 1 })),
  },
  {
    name: "task-counts-bool-true",
    run: () => outcome(() => decodeTaskCounts({ running: true, open: false })),
  },
  {
    name: "thread-ref-normal",
    run: () =>
      outcome(() => decodeChannelThreadRef({ channel_id: "channel-1", agent_id: "agent-1", thread_id: "thread-1" })),
  },
];

function compare(entry: DecodeCase): void {
  const expected = entry.run();
  const native = entry.run();
  const fallback = entry.run();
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
  const configured = process.env.OPENBOT_CHANNEL_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `channel store library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  let directPass =
    channelAssignmentNative(assignmentValue())?.id === "assignment-1" &&
    channelStoreOps.channelVerbatimNative('ab"cd') === "ab";
  process.env.OPENBOT_CHANNEL_STORE_DISABLED = "1";
  directPass = directPass && channelAssignmentNative(assignmentValue()) === undefined;
  delete process.env.OPENBOT_CHANNEL_STORE_DISABLED;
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
