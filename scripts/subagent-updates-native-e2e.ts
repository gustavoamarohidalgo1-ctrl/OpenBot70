import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CONVERSATION_SUBAGENT_STATUSES,
  CONVERSATION_SUBAGENT_STEP_LIMIT,
  type ConversationSubagent,
  type ConversationSubagentStatus,
  type ConversationSubagentStep,
  type ConversationSubagentStepKind,
} from "@openbot/contracts/ipc";
import {
  foldClaudeSubagentCall,
  foldClaudeSubagentMessage,
  foldClaudeSubagentResult,
  newSubagentState,
  stopRunningSubagents,
} from "../src/backend/agent/subagent-updates";
import {
  type SubagentPushNative,
  type SubagentToolFieldsNative,
  operations as subagentUpdatesOps,
} from "../src/backend/agent/subagent-updates-native";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("agent/subagent-updates");

function subagentPushStepNative(
  ids: readonly string[],
  stepId: string,
  trimmedText: string,
  limit: number,
): SubagentPushNative | undefined {
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return undefined;
  if (typeof stepId !== "string" || typeof trimmedText !== "string") return undefined;
  if (!Number.isSafeInteger(limit) || limit < 0) return undefined;
  const result = callNative({ op: "pushStep", ids, stepId, text: trimmedText, limit });
  if (!result) return undefined;
  if (typeof result.index !== "number" || !Number.isSafeInteger(result.index)) return undefined;
  if (typeof result.drop !== "number" || !Number.isSafeInteger(result.drop) || result.drop < 0) return undefined;
  if (result.action === "reject" && result.index === -1 && result.drop === 0) {
    return { action: "reject", index: -1, drop: 0 };
  }
  if (result.action === "replace" && result.index >= 0 && result.drop === 0) {
    return { action: "replace", index: result.index, drop: 0 };
  }
  if (result.action === "append" && result.index === -1) {
    return { action: "append", index: -1, drop: result.drop };
  }
  return undefined;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || value === undefined || typeof value === "string";
}

function isStatus(value: unknown): value is ConversationSubagentStatus {
  return typeof value === "string" && STATUSES.has(value);
}
const STATUSES = new Set<string>(CONVERSATION_SUBAGENT_STATUSES);

function subagentEndDecisionNative(
  currentStatus: string,
  newStatus: string,
  error: string | null,
): { readonly apply: boolean; readonly setError: boolean } | undefined {
  if (!isStatus(currentStatus) || !isStatus(newStatus) || newStatus === "running") return undefined;
  if (!isNullableString(error)) return undefined;
  return callNative.api.endDecision(currentStatus, newStatus, error ?? null);
}

function endSubagent(
  subagent: ConversationSubagent,
  status: Exclude<ConversationSubagentStatus, "running">,
  endedAt: string,
  error: string | null = null,
): boolean {
  const native = subagentEndDecisionNative(subagent.status, status, error);
  if (!native) throw new Error("Native operation is unavailable.");
  if (native.apply !== true) return false;
  subagent.status = status;
  subagent.endedAt = endedAt;
  if (native.setError ?? Boolean(error)) subagent.error = error;
  return true;
}

function subagentReportSkipNative(
  last: { readonly id: string; readonly kind: string; readonly text: string } | null,
  subagentId: string,
  trimmedText: string,
): boolean | undefined {
  if (
    last !== null &&
    (typeof last.id !== "string" || typeof last.kind !== "string" || typeof last.text !== "string")
  ) {
    return undefined;
  }
  if (typeof subagentId !== "string" || typeof trimmedText !== "string") return undefined;
  return callNative.select(
    "boolean",
    {
      op: "reportSkip",
      lastId: last?.id ?? null,
      lastKind: last?.kind ?? null,
      lastText: last?.text ?? null,
      subagentId,
      trimmedText,
    },
    "skip",
  );
}

function pushSubagentStep(subagent: ConversationSubagent, step: ConversationSubagentStep): boolean {
  const text = step.text.trim();
  const native = subagentPushStepNative(
    subagent.steps.map((candidate) => candidate.id),
    step.id,
    text,
    CONVERSATION_SUBAGENT_STEP_LIMIT,
  );
  if (native !== undefined) {
    if (native.action === "reject") return false;
    if (native.action === "replace") {
      subagent.steps[native.index] = { ...step, text };
    } else {
      subagent.steps.push({ ...step, text });
      if (native.drop > 0) subagent.steps.splice(0, native.drop);
    }
    return true;
  }
  if (!text) return false;
  const existing = subagent.steps.findIndex((candidate) => candidate.id === step.id);
  if (existing >= 0) {
    subagent.steps[existing] = { ...step, text };
    return true;
  }
  subagent.steps.push({ ...step, text });
  if (subagent.steps.length > CONVERSATION_SUBAGENT_STEP_LIMIT) {
    subagent.steps.splice(0, subagent.steps.length - CONVERSATION_SUBAGENT_STEP_LIMIT);
  }
  return true;
}

function pushSubagentReport(subagent: ConversationSubagent, text: string): void {
  const last = subagent.steps.at(-1);
  const nativeSkip = subagentReportSkipNative(
    last ? { id: last.id, kind: last.kind, text: last.text } : null,
    subagent.id,
    text.trim(),
  );
  if (nativeSkip) return;
  if (last?.kind === "text" && last.id !== `${subagent.id}:result` && last.text === text.trim()) return;
  pushSubagentStep(subagent, { id: `${subagent.id}:result`, kind: "text", text });
}

function subagentToolStepNative(
  fields: SubagentToolFieldsNative,
): { kind: ConversationSubagentStepKind; text: string } | undefined {
  if (
    typeof fields.name !== "string" ||
    typeof fields.filePath !== "string" ||
    typeof fields.notebookPath !== "string" ||
    typeof fields.pattern !== "string" ||
    typeof fields.command !== "string" ||
    typeof fields.query !== "string" ||
    typeof fields.url !== "string"
  ) {
    return undefined;
  }
  return callNative.decode("subagentToolStepNative", { op: "toolStep", ...fields });
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "subagent-updates-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function fields(over: Partial<SubagentToolFieldsNative>): SubagentToolFieldsNative {
  return {
    name: "Read",
    filePath: "",
    notebookPath: "",
    pattern: "",
    command: "",
    query: "",
    url: "",
    ...over,
  };
}

function toolIs(over: Partial<SubagentToolFieldsNative>, kind: string, text: string): boolean {
  return JSON.stringify(subagentToolStepNative(fields(over))) === JSON.stringify({ kind, text });
}

record("toolStep:read-file", toolIs({ filePath: "/a.ts" }, "read", "/a.ts"), true);
record("toolStep:read-notebook-fallback", toolIs({ filePath: "", notebookPath: "/n.ipynb" }, "read", "/n.ipynb"), true);
record(
  "toolStep:notebook-read",
  toolIs({ name: "NotebookRead", notebookPath: "/nb.ipynb" }, "read", "/nb.ipynb"),
  true,
);
record("toolStep:grep", toolIs({ name: "Grep", pattern: "TODO" }, "search", "TODO"), true);
record("toolStep:glob", toolIs({ name: "Glob", pattern: "*.ts" }, "search", "*.ts"), true);
record("toolStep:edit", toolIs({ name: "Edit", filePath: "/e.ts" }, "edit", "/e.ts"), true);
record(
  "toolStep:multi-edit-notebook",
  toolIs({ name: "MultiEdit", notebookPath: "/m.ipynb" }, "edit", "/m.ipynb"),
  true,
);
record("toolStep:write", toolIs({ name: "Write", filePath: "/w.ts" }, "edit", "/w.ts"), true);
record(
  "toolStep:notebook-edit",
  toolIs({ name: "NotebookEdit", notebookPath: "/ne.ipynb" }, "edit", "/ne.ipynb"),
  true,
);
record("toolStep:bash", toolIs({ name: "Bash", command: "ls -la" }, "command", "ls -la"), true);
record("toolStep:web-search", toolIs({ name: "WebSearch", query: "news" }, "web", "news"), true);
record(
  "toolStep:web-fetch",
  toolIs({ name: "WebFetch", url: "https://example.test" }, "web", "https://example.test"),
  true,
);
record("toolStep:default-name", toolIs({ name: "CustomTool" }, "tool", "CustomTool"), true);

record(
  "pushStep:append",
  JSON.stringify(subagentPushStepNative(["a", "b"], "c", "hi", 40)) === '{"action":"append","index":-1,"drop":0}',
  true,
);
record(
  "pushStep:replace",
  JSON.stringify(subagentPushStepNative(["a", "b"], "a", "hi", 40)) === '{"action":"replace","index":0,"drop":0}',
  true,
);
record(
  "pushStep:reject-blank",
  JSON.stringify(subagentPushStepNative(["a"], "b", "", 40)) === '{"action":"reject","index":-1,"drop":0}',
  true,
);
record(
  "pushStep:append-over-limit",
  JSON.stringify(
    subagentPushStepNative(
      Array.from({ length: 40 }, (_unused, index) => `s${index}`),
      "new",
      "hi",
      40,
    ),
  ) === '{"action":"append","index":-1,"drop":1}',
  true,
);
record(
  "pushStep:replace-at-limit-no-drop",
  JSON.stringify(
    subagentPushStepNative(
      Array.from({ length: 40 }, (_unused, index) => `s${index}`),
      "s5",
      "hi",
      40,
    ),
  ) === '{"action":"replace","index":5,"drop":0}',
  true,
);

record(
  "reportSkip:same-text",
  subagentReportSkipNative({ id: "s1", kind: "text", text: "done" }, "sub", "done") === true,
  true,
);
record(
  "reportSkip:result-step-not-skipped",
  subagentReportSkipNative({ id: "sub:result", kind: "text", text: "done" }, "sub", "done") === false,
  true,
);
record(
  "reportSkip:tool-kind",
  subagentReportSkipNative({ id: "s1", kind: "tool", text: "done" }, "sub", "done") === false,
  true,
);
record(
  "reportSkip:different-text",
  subagentReportSkipNative({ id: "s1", kind: "text", text: "other" }, "sub", "done") === false,
  true,
);
record("reportSkip:no-last", subagentReportSkipNative(null, "sub", "done") === false, true);

record(
  "end:running-with-error",
  JSON.stringify(subagentEndDecisionNative("running", "failed", "boom")) === '{"apply":true,"setError":true}',
  true,
);
record(
  "end:running-empty-error",
  JSON.stringify(subagentEndDecisionNative("running", "completed", "")) === '{"apply":true,"setError":false}',
  true,
);
record(
  "end:running-null-error",
  JSON.stringify(subagentEndDecisionNative("running", "completed", null)) === '{"apply":true,"setError":false}',
  true,
);
record(
  "end:already-ended",
  JSON.stringify(subagentEndDecisionNative("completed", "failed", "boom")) === '{"apply":false,"setError":false}',
  true,
);
record("end:running-status-rejected", subagentEndDecisionNative("running", "running", null) === undefined, false);

record("resultJoin:with-empty", subagentUpdatesOps.subagentResultJoinNative(["a", "", "b"]) === "a\n\nb", true);
record("resultJoin:empty", subagentUpdatesOps.subagentResultJoinNative([]) === "", true);

{
  const rows: Array<[boolean, boolean, boolean, boolean]> = [
    [true, true, false, true],
    [true, false, false, false],
    [false, false, false, true],
    [false, true, true, false],
    [true, true, true, false],
    [false, false, true, false],
    [true, false, true, false],
    [false, true, false, true],
  ];
  for (const [background, keepBackground, isKept, expected] of rows) {
    record(
      `stopVerdict:${background}-${keepBackground}-${isKept}`,
      subagentUpdatesOps.subagentStopVerdictNative(background, keepBackground, isKept) === expected,
      true,
    );
  }
}

function makeSubagent(over: Partial<ConversationSubagent>): ConversationSubagent {
  return {
    id: "sub",
    title: "Title",
    agentType: null,
    prompt: null,
    status: "running",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: null,
    steps: [],
    error: null,
    ...over,
  };
}

const now = "2026-01-01T01:00:00.000Z";

{
  const subagent = makeSubagent({});
  record(
    "wired:push-trims",
    pushSubagentStep(subagent, { id: "s1", kind: "tool", text: "  hello  " }) === true &&
      subagent.steps[0]?.text === "hello",
    true,
  );
  record(
    "wired:push-replaces",
    pushSubagentStep(subagent, { id: "s1", kind: "tool", text: "again" }) === true &&
      subagent.steps.length === 1 &&
      subagent.steps[0]?.text === "again",
    true,
  );
  record(
    "wired:push-blank-rejected",
    pushSubagentStep(subagent, { id: "s2", kind: "tool", text: "   " }) === false && subagent.steps.length === 1,
    true,
  );
  const capped = makeSubagent({});
  for (let index = 0; index <= 40; index += 1) {
    pushSubagentStep(capped, { id: `s${index}`, kind: "tool", text: `t${index}` });
  }
  record("wired:push-limit", capped.steps.length === 40 && capped.steps[0]?.id === "s1", true);
}

{
  const subagent = makeSubagent({ steps: [{ id: "x", kind: "text", text: "done" }] });
  pushSubagentReport(subagent, " done ");
  record("wired:report-skip", subagent.steps.length === 1, true);
  pushSubagentReport(subagent, "other");
  record(
    "wired:report-append",
    subagent.steps.length === 2 && subagent.steps[1]?.id === "sub:result" && subagent.steps[1]?.text === "other",
    true,
  );
  pushSubagentReport(subagent, "other");
  record("wired:report-replace-result", subagent.steps.length === 2, true);
}

{
  const subagent = makeSubagent({});
  record(
    "wired:end-applies",
    endSubagent(subagent, "completed", now, "") === true &&
      subagent.status === "completed" &&
      subagent.endedAt === now &&
      subagent.error === null,
    true,
  );
  record(
    "wired:end-again-false",
    endSubagent(subagent, "failed", now, "boom") === false && subagent.status === "completed",
    true,
  );
  const failed = makeSubagent({});
  endSubagent(failed, "failed", now, "boom");
  record("wired:end-sets-error", failed.error === "boom", true);
}

{
  const state = newSubagentState();
  foldClaudeSubagentCall(state, "t1", { id: "c1", name: "Agent", input: { description: "D", prompt: "P" } }, now);
  const changed = foldClaudeSubagentResult(
    state,
    "c1",
    { content: [{ text: "first" }, { text: "second" }, { other: 1 }, "raw"] },
    false,
    "",
    now,
  );
  record(
    "wired:claude-result-join",
    changed?.subagents[0]?.steps[0]?.text === "first second" && changed.subagents[0]?.status === "completed",
    true,
  );
}

{
  const state = newSubagentState();
  foldClaudeSubagentCall(state, "t1", { id: "c1", name: "Agent", input: { description: "D", prompt: "P" } }, now);
  const changed = foldClaudeSubagentMessage(state, "c1", "m1", {
    content: [
      { type: "tool_use", id: "tool1", name: "Bash", input: { command: "ls -la" } },
      { type: "tool_use", id: "tool2", name: "Read", input: { notebook_path: "/n.ipynb" } },
    ],
  });
  record(
    "wired:tool-steps-from-message",
    changed?.subagents[0]?.steps[0]?.kind === "command" &&
      changed.subagents[0]?.steps[0]?.text === "ls -la" &&
      changed.subagents[0]?.steps[1]?.kind === "read" &&
      changed.subagents[0]?.steps[1]?.text === "/n.ipynb",
    true,
  );
}

{
  const normal = makeSubagent({ id: "n1" });
  const backgrounded = makeSubagent({ id: "b1", background: true });
  const kept = makeSubagent({ id: "k1" });
  const group = [normal, backgrounded, kept];
  const changed = stopRunningSubagents(group, now, {
    background: false,
    keep: new Set(["k1"]),
  });
  record(
    "wired:stop-running-selection",
    changed === true &&
      group.find((entry) => entry.id === "n1")?.status === "stopped" &&
      group.find((entry) => entry.id === "b1")?.status === "running" &&
      group.find((entry) => entry.id === "k1")?.status === "running",
    true,
  );
  const backgroundGroup = [backgrounded];
  const changedBackground = stopRunningSubagents(backgroundGroup, now, { background: true });
  record(
    "wired:stop-background-when-allowed",
    changedBackground === true && backgroundGroup.find((entry) => entry.id === "b1")?.status === "stopped",
    true,
  );
}

record("nonascii:tool-step-fallback", subagentToolStepNative(fields({ name: "café" })) === undefined, false);
record("nonascii:result-join-fallback", subagentUpdatesOps.subagentResultJoinNative(["café"]) === undefined, false);
record(
  "nonascii:wired-push-keeps",
  (() => {
    const subagent = makeSubagent({});
    return (
      pushSubagentStep(subagent, { id: "s1", kind: "text", text: "café" }) === true &&
      subagent.steps[0]?.text === "café"
    );
  })(),
  false,
);

process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED = "1";
record("disabled-env:facade-undefined", subagentUpdatesOps.subagentResultJoinNative(["a"]) === undefined, false);
delete process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED;
record(
  "disabled-env:wired-push",
  (() => {
    const subagent = makeSubagent({});
    return (
      pushSubagentStep(subagent, { id: "s1", kind: "tool", text: " hi " }) === true && subagent.steps[0]?.text === "hi"
    );
  })(),
  false,
);
record(
  "disabled-env:wired-end",
  (() => {
    const subagent = makeSubagent({});
    return endSubagent(subagent, "completed", now) === true && subagent.status === "completed";
  })(),
  false,
);
delete process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED;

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
  throw new Error(`${report.failed} subagent updates case(s) differ. See ${join(outDir, "report.json")}`);
}
