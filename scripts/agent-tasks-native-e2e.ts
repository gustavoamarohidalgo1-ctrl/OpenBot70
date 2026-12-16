import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type AttachmentSummary, type ConversationMessage, isAttachmentSummary } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  branchTitleNative,
  callNative,
  isStartedTaskNative,
  messagedTaskResultNative,
  previewTextNative,
  publicHoldNative,
  runPagesNative,
  startedTaskResultNative,
  taskReportTextNative,
  taskTitleNative,
} from "../src/backend/agent-tasks/agent-tasks-native";
import { isPlainJsonValue } from "../src/backend/native-guards";

function branchFilesNative(messages: readonly ConversationMessage[]): AttachmentSummary[] | undefined {
  const prepared: DynamicRecord[] = [];
  for (const message of messages) {
    const attachments = message.attachments ?? null;
    const voice = message.voiceRecording ?? null;
    if (attachments !== null && (!Array.isArray(attachments) || !attachments.every(isPlainJsonValue))) {
      return undefined;
    }
    if (voice !== null && !isPlainJsonValue(voice)) return undefined;
    prepared.push({ attachments, hasVoice: Boolean(message.voiceRecording), voice });
  }
  const files = callNative.api.branchFilesNative(prepared);
  return files?.every(isAttachmentSummary) ? files : undefined;
}
const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-tasks-native-e2e");

function libraryFile(): "openbot_native.dll" | "libopenbot_native.dylib" | "libopenbot_native.so" {
  if (process.platform === "win32") return "openbot_native.dll";
  if (process.platform === "darwin") return "libopenbot_native.dylib";
  return "libopenbot_native.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function check(name: string, run: () => void): void {
  let pass = true;
  try {
    run();
  } catch {
    pass = false;
  }
  results.push({ name, pass });
}

function attachment(id: string): AttachmentSummary {
  return {
    id,
    name: `${id}.txt`,
    size: 10,
    kind: "file",
    mimeType: "text/html",
    previewKind: "text",
    previewUrl: null,
  };
}

function message(overrides: Partial<ConversationMessage>): ConversationMessage {
  return {
    id: "m1",
    author: "assistant",
    text: "page text",
    createdAt: "2026-01-01T00:00:00.000Z",
    status: "completed",
    ...overrides,
  };
}

const STARTED_NOTE =
  "The task runs in its own conversation beside this chat, and the user can follow it in its tab. When its turn ends, OpenBot sends its final answer to your main chat as a task report. Start the other independent tasks now, do the quick parts yourself, tell the user in one sentence what runs, and end your turn. Do not wait for the task or read it to check progress.";

function directChecks(): void {
  check("archive-idle-agent-tasks", () => {
    const idle = {
      origin: "agent",
      finished: true,
      branch: null,
      routineId: null,
      updatedAt: "2026-01-02",
      held: false,
      userWritten: false,
    };
    const open = [
      { ...idle, taskId: "recent" },
      { ...idle, taskId: "held", held: true },
      { ...idle, taskId: "user", userWritten: true },
      { ...idle, taskId: "routine", routineId: "routine" },
      { ...idle, taskId: "branch", branch: {} },
      { ...idle, taskId: "running", finished: false },
      { ...idle, taskId: "own", origin: "user" },
      { ...idle, taskId: "old", updatedAt: "2026-01-01" },
    ];
    type Admission = {
      starting: boolean;
      running: boolean;
      reopening: boolean;
      openCount: number;
      open: typeof open;
      limit: number;
      unfinishedLimit: number;
    };
    const admit = (fields: Partial<Admission>) =>
      callNative.shape(
        {
          op: "admission",
          starting: true,
          running: false,
          reopening: false,
          openCount: open.length,
          open,
          limit: open.length,
          unfinishedLimit: 8,
          ...fields,
        },
        { action: "text", archive: "strings" },
      );
    assert.deepEqual(admit({}), { action: "start", archive: ["old", "recent"] });
    assert.deepEqual(admit({ limit: open.length + 1 }), { action: "start", archive: ["old"] });
    assert.deepEqual(admit({ limit: open.length + 2 }), { action: "start", archive: [] });
    assert.deepEqual(admit({ unfinishedLimit: 1 }), { action: "unfinished", archive: [] });
    assert.deepEqual(admit({ starting: false, reopening: true }), { action: "full", archive: [] });
    assert.deepEqual(admit({ starting: false, reopening: true, openCount: 2 }), { action: "reopen", archive: [] });
    assert.deepEqual(admit({ starting: false, running: true, unfinishedLimit: 1 }), { action: "message", archive: [] });
    assert.deepEqual(admit({ open: open.map((task) => ({ ...task, held: true })) }), { action: "full", archive: [] });
  });
  check("queued-replies-by-task", () => {
    const task = { taskId: "a", closedAt: null, outcome: "failed", error: "failed" };
    const queued = [{ deliveryId: "delivery", createdAt: "now", text: "alpha" }];
    const tasks = callNative.select("records", {
      op: "publicTasks",
      preview: 3,
      tasks: [
        { task, queued },
        { task: { ...task, taskId: "b", closedAt: "then", outcome: null }, activeTurnId: "ignored", queued },
        { task: { ...task, taskId: "c" }, queued: [], active: true },
      ],
      awaited: ["a", "b", "a", "other"].map((taskId, index) => ({
        taskId,
        messageId: String(index),
        recipientAgentId: "r",
        status: "running",
      })),
    });
    assert.deepEqual(
      tasks?.map((item) => item.state),
      ["queued", "closed", "running"],
    );
    assert.deepEqual(tasks?.[0]?.queuedMessages, [{ deliveryId: "delivery", createdAt: "now", text: "alp" }]);
    assert.deepEqual(
      tasks?.[0]?.awaitedReplies,
      ["0", "2"].map((messageId) => ({ messageId, recipientAgentId: "r", status: "running" })),
    );
    assert.deepEqual(tasks?.[1]?.queuedMessages, []);
    assert.deepEqual(tasks?.[1]?.awaitedReplies, []);
    assert.equal(tasks?.[1]?.activeTurnId, null);
    assert.equal(tasks?.[1]?.error, null);
    assert.equal(tasks?.[0]?.error, "failed");
  });
  check("started-result-no-waiting", () => {
    assert.deepStrictEqual(startedTaskResultNative({ taskId: "t1", title: "My task" }, []), {
      success: true,
      contentItems: [
        {
          type: "inputText",
          text: JSON.stringify({ taskId: "t1", title: "My task", note: STARTED_NOTE }),
        },
      ],
    });
  });
  check("started-result-with-waiting", () => {
    assert.deepStrictEqual(startedTaskResultNative({ taskId: "t2", title: "Other" }, ["a1", "a2"]), {
      success: true,
      contentItems: [
        {
          type: "inputText",
          text: JSON.stringify({
            taskId: "t2",
            title: "Other",
            note: `${STARTED_NOTE} a1, a2 still wait for the result of their request: OpenBot sends them your answer to the task report as your reply. Do not send them a status or a result now.`,
          }),
        },
      ],
    });
  });
  check("messaged-result-running", () => {
    assert.deepStrictEqual(messagedTaskResultNative({ taskId: "t3", title: "Third" }, true), {
      success: true,
      contentItems: [
        {
          type: "inputText",
          text: JSON.stringify({
            taskId: "t3",
            title: "Third",
            state: "queued after the current turn of the task",
            note: "The task answers in its own conversation, and OpenBot sends that answer to your main chat as a task report. Continue with other work or end your turn.",
          }),
        },
      ],
    });
  });
  check("messaged-result-sent", () => {
    const result = messagedTaskResultNative({ taskId: "t3", title: "Third" }, false);
    const text = result?.contentItems[0]?.text ?? "";
    assert.strictEqual(JSON.parse(text).state, "sent");
  });
  check("is-started-task", () => {
    assert.strictEqual(isStartedTaskNative({ origin: "agent", routineId: null, branch: null }), true);
    assert.strictEqual(isStartedTaskNative({ origin: "user", routineId: null, branch: null }), false);
    assert.strictEqual(isStartedTaskNative({ origin: "agent", routineId: "r1", branch: null }), false);
    assert.strictEqual(isStartedTaskNative({ origin: "agent", routineId: null, branch: { x: 1 } }), false);
  });
  check("branch-title-fresh", () => {
    assert.strictEqual(branchTitleNative("My Task", []), "My Task #2");
    assert.strictEqual(branchTitleNative("My Task", ["My Task #2", "My Task #5", "Other #9"]), "My Task #6");
    assert.strictEqual(branchTitleNative("My Task", ["My Task #12345"]), "My Task #2");
  });
  check("branch-title-long", () => {
    const long = "x".repeat(200);
    const expected = `${"x".repeat(113)}… #2`;
    assert.strictEqual(branchTitleNative(long, []), expected);
  });
  check("public-hold-mapping", () => {
    assert.strictEqual(publicHoldNative(null), null);
    assert.strictEqual(publicHoldNative("providers-not-ready"), null);
    assert.strictEqual(publicHoldNative("provider-start"), null);
    assert.strictEqual(publicHoldNative("task-limit"), "task-limit");
    assert.strictEqual(publicHoldNative("endpoint-reload"), "agent-restarting");
    assert.strictEqual(publicHoldNative("provider-cli-replaced"), "agent-restarting");
    assert.strictEqual(publicHoldNative("usage-limit"), "usage-limit");
    assert.strictEqual(publicHoldNative("machine"), "server-busy");
    assert.strictEqual(publicHoldNative("one-turn"), "one-turn");
    assert.strictEqual(publicHoldNative("sign-in"), "sign-in");
    assert.strictEqual(publicHoldNative("something-else"), "agent-busy");
    assert.strictEqual(publicHoldNative(""), "agent-busy");
  });
  check("task-report-answer", () => {
    assert.strictEqual(
      taskReportTextNative({
        title: "Title",
        error: "err",
        status: "completed",
        answer: "  trimmed answer  ",
        answerLimit: 6000,
        errorLimit: 500,
        cutMark: "[…]",
      }),
      "trimmed answer",
    );
  });
  check("task-report-cut", () => {
    assert.strictEqual(
      taskReportTextNative({
        title: "Title",
        error: null,
        status: "completed",
        answer: "a".repeat(6001),
        answerLimit: 6000,
        errorLimit: 500,
        cutMark: "[…]",
      }),
      `${"a".repeat(6000)}\n[…]`,
    );
  });
  check("task-report-failed-error", () => {
    assert.strictEqual(
      taskReportTextNative({
        title: "Title",
        error: "b".repeat(600),
        status: "failed",
        answer: "   ",
        answerLimit: 6000,
        errorLimit: 500,
        cutMark: "[…]",
      }),
      "b".repeat(500),
    );
  });
  check("task-report-fallback-title", () => {
    assert.strictEqual(
      taskReportTextNative({
        title: "Title",
        error: null,
        status: "completed",
        answer: null,
        answerLimit: 6000,
        errorLimit: 500,
        cutMark: "[…]",
      }),
      "Title",
    );
  });
  check("task-title-first-line", () => {
    assert.strictEqual(taskTitleNative("\n\n  Hello world  \nsecond line"), "Hello world");
    assert.strictEqual(taskTitleNative(""), "");
    assert.strictEqual(taskTitleNative("   \n\t"), "");
  });
  check("preview-text", () => {
    assert.strictEqual(previewTextNative("abcdef", 3), "abc");
    assert.strictEqual(previewTextNative("ab", 10), "ab");
    assert.strictEqual(previewTextNative("a😀b", 2), undefined);
    assert.strictEqual(previewTextNative("a😀b", 3), "a😀");
  });
  check("run-pages-dedupe", () => {
    const visual = (id: string, text: string): ConversationMessage =>
      message({
        id,
        text,
        itemType: "visual-reply:",
        attachments: [attachment(id)],
      });
    const messages = [
      message({ id: "u1", author: "user", text: "question" }),
      visual("v1", "page one"),
      visual("v2", "page two"),
      visual("v3", "page one"),
      message({ id: "a1", author: "assistant", text: "plain" }),
    ];
    const result = runPagesNative(messages);
    assert.deepStrictEqual(
      result?.map((entry) => entry.id),
      ["v3", "v2"],
    );
  });
  check("run-pages-before-last-user", () => {
    const visual = (id: string, text: string): ConversationMessage =>
      message({ id, text, itemType: "visual-reply:", attachments: [attachment(id)] });
    const messages = [
      visual("v0", "old page"),
      message({ id: "u1", author: "agent", text: "delegated" }),
      visual("v1", "new page"),
    ];
    assert.deepStrictEqual(
      runPagesNative(messages)?.map((entry) => entry.id),
      ["v1"],
    );
  });
  check("branch-files-flatten", () => {
    const messages = [
      message({ attachments: [attachment("a1"), attachment("a2")] }),
      message({ voiceRecording: attachment("voice1") }),
      message({}),
    ];
    assert.deepStrictEqual(
      branchFilesNative(messages)?.map((entry) => entry.id),
      ["a1", "a2", "voice1"],
    );
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_NATIVE_REQUEST_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `agent tasks library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_AGENT_TASKS_DISABLED = "1";
  const disabledUndefined =
    branchTitleNative("My Task", []) === undefined &&
    publicHoldNative("task-limit") === undefined &&
    previewTextNative("abcdef", 3) === undefined &&
    runPagesNative([]) === undefined;
  delete process.env.OPENBOT_AGENT_TASKS_DISABLED;
  results.push({ name: "direct-disabled-undefined", pass: disabledUndefined });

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
