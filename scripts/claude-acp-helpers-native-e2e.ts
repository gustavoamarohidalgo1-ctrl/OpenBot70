import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RequestError } from "@agentclientprotocol/sdk";
import { attachmentMimeTypeForName } from "@openbot/contracts/attachment-files";
import {
  operations as acpHelpersOps,
  acpRequestCauseNative,
  afterShownTailNative,
} from "../src/backend/acp-helpers-native";
import { isTurnContextBlock } from "../src/backend/agent/developer-instructions";
import { USER_LANGUAGE_LINE } from "../src/backend/agent/openbot-personality";
import { messageText } from "../src/backend/claude-client";
import { getString } from "../src/backend/protocol";

const CLAUDE_MCP_RETRY_MS = { first: 60_000, max: 30 * 60_000 } as const;
function droppedClaudeMcpServers(
  rows: unknown,
  recovery: { servers: Set<string>; retries: Map<string, { at: number; delay: number }> },
  now: number,
): string[] {
  const native = claudeHelpersOps.droppedClaudeMcpServersNative.document<{
    names: string[];
    retries: { name: string; at: number; delay: number }[];
  }>("object", {
    rows,
    servers: [...recovery.servers],
    retries: [...recovery.retries].map(([name, retry]) => ({ name, at: retry.at, delay: retry.delay })),
    now,
    firstDelay: CLAUDE_MCP_RETRY_MS.first,
    maxDelay: CLAUDE_MCP_RETRY_MS.max,
  });
  if (native && Array.isArray(native.names) && Array.isArray(native.retries)) {
    try {
      recovery.retries.clear();
      for (const retry of native.retries) recovery.retries.set(retry.name, { at: retry.at, delay: retry.delay });
      return native.names;
    } catch {}
  }
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const name = getString(row, "name");
    if (!name || !recovery.servers.has(name)) return [];
    const status = getString(row, "status");
    if (status === "connected") recovery.retries.delete(name);
    if (status !== "failed" && status !== "needs-auth") return [];
    const retry = recovery.retries.get(name);
    if (retry && now < retry.at) return [];
    const delay = retry ? Math.min(retry.delay * 2, CLAUDE_MCP_RETRY_MS.max) : CLAUDE_MCP_RETRY_MS.first;
    recovery.retries.set(name, { at: now + delay, delay });
    return [name];
  });
}

import { LOST_BACKGROUND_WORK_TAG } from "../src/backend/conversation-snapshots";

const DAMAGED_SESSION_STORE =
  /\bdatabase disk image is malformed\b|\bfile is not a database\b|\bdatabase (?:is )?corrupt/iu;
const UNREADABLE_SESSION_STORE = /^Invalid Unified session store:/u;
function isUnloadableSession(error: unknown, method: "load" | "resume"): boolean {
  const native = acpHelpersOps.isUnloadableSessionNative({
    isRequestError: error instanceof RequestError,
    code: error instanceof RequestError && typeof error.code === "number" ? error.code : null,
    method,
    damagedMatches: error instanceof RequestError && DAMAGED_SESSION_STORE.test(error.message),
    unreadableMatches:
      method === "load" && error instanceof RequestError && UNREADABLE_SESSION_STORE.test(error.message),
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function lostBackgroundTaskLine(task: { type: string; description?: string | null; id: string }): string {
  const native = claudeHelpersOps.lostBackgroundTaskLineNative.from(task.type, task.description ?? null, task.id);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function lostBackgroundWorkNote(tasks: readonly { type: string; description?: string | null; id: string }[]): string {
  const native = claudeHelpersOps.lostBackgroundWorkNoteNative({
    lines: tasks.map(lostBackgroundTaskLine),
    tag: LOST_BACKGROUND_WORK_TAG,
    languageLine: USER_LANGUAGE_LINE,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

function promptImage(
  bytes: Buffer,
  path: string,
  fitImage: ((bytes: Buffer) => { dataUrl: string }) | null | undefined,
): { data: string; mimeType: string } {
  const fitted = fitImage && bytes.length > 1024 * 1024 ? fitImage(bytes) : null;
  const native = acpHelpersOps.promptImageNative.document<{ data: string; mimeType: string }>("object", {
    bytesBase64: bytes.toString("base64"),
    fallbackMime: attachmentMimeTypeForName(path),
    fittedDataUrl: fitted && typeof fitted === "object" ? fitted.dataUrl : null,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-acp-helpers-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

const runtime = {
  activeTurn: null,
  config: { persistSession: true, profileGeneration: false },
  backgroundRoster: [{ id: "task-1", type: "local_agent", description: "sub work" }],
  unreportedTasks: [
    { id: "task-1", type: "local_agent", description: "sub work" },
    { id: "task-2", type: "local_bash", description: "build" },
  ],
  endedTaskTurns: ["turn-0"],
  taskTurns: new Map([
    ["task-1", "turn-1"],
    ["task-2", "turn-2"],
  ]),
};
push(
  results,
  "lost-background-work",
  parsed(
    claudeHelpersOps.lostBackgroundWorkNative({
      hasActiveTurn: false,
      persistSession: true,
      profileGeneration: false,
      backgroundRoster: runtime.backgroundRoster,
      unreportedTasks: runtime.unreportedTasks,
      endedTaskTurns: runtime.endedTaskTurns,
      taskTurns: [
        { taskId: "task-1", origin: "turn-1" },
        { taskId: "task-2", origin: "turn-2" },
      ],
    }),
  ),
  {
    tasks: [
      { id: "task-1", type: "local_agent", description: "sub work" },
      { id: "task-2", type: "local_bash", description: "build" },
    ],
    origins: ["turn-0", "turn-1", "turn-2"],
  },
);
push(
  results,
  "lost-background-note",
  claudeHelpersOps.lostBackgroundWorkNoteNative({
    lines: ["- Subagent \"sub work\": resume it with SendMessage to 'task-1'."],
    tag: "openbot_lost_background_work",
    languageLine: USER_LANGUAGE_LINE,
  }),
  lostBackgroundWorkNote(runtime.backgroundRoster),
);

const msg = {
  role: "user",
  content: [
    { type: "text", text: "<openbot_saved_memories>\nsecret" },
    { type: "text", text: "visible text" },
    { type: "image", source: {} },
  ],
};
const flags = msg.content.map((block) => typeof block.text === "string" && isTurnContextBlock(block.text));
push(
  results,
  "message-text",
  claudeHelpersOps.messageTextNative({ message: msg, contextFlags: flags }),
  messageText(msg),
);
push(results, "dynamic-content", parsed(claudeHelpersOps.dynamicContentNative({ type: "inputText", text: "hello" })), [
  { type: "text", text: "hello" },
]);
push(
  results,
  "is-other-turn-result",
  claudeHelpersOps.isOtherTurnResultNative({
    taken: [],
    messageIds: [],
    originKind: "task-notification",
    numTurns: 0,
    subtype: "success",
    isError: false,
    hasResult: false,
  }),
  true,
);

const rows = [
  { name: "srv-a", status: "failed" },
  { name: "srv-b", status: "failed" },
  { name: "srv-c", status: "failed" },
];
const droppedNative = claudeHelpersOps.droppedClaudeMcpServersNative({
  rows,
  servers: ["srv-a", "srv-b"],
  retries: [{ name: "srv-b", at: 0, delay: 1000 }],
  now: 5000,
  firstDelay: 60000,
  maxDelay: 1800000,
});
const recovery2 = {
  servers: new Set(["srv-a", "srv-b"]),
  retries: new Map<string, { at: number; delay: number }>([["srv-b", { at: 0, delay: 1000 }]]),
  running: false,
  primed: false,
};
const droppedExpected = droppedClaudeMcpServers(rows, recovery2, 5000);
push(results, "dropped-servers", droppedNative === undefined ? undefined : parsed(droppedNative), {
  names: droppedExpected,
  retries: [...recovery2.retries].map(([name, r]) => ({ name, at: r.at, delay: r.delay })),
});

const imageBytes = Buffer.from([1, 2, 3, 4]);
push(
  results,
  "prompt-image",
  parsed(
    acpHelpersOps.promptImageNative({
      bytesBase64: imageBytes.toString("base64"),
      fallbackMime: "image/png",
      fittedDataUrl: null,
    }),
  ),
  promptImage(imageBytes, "photo.png", null),
);

push(
  results,
  "calls-bridge-tool",
  acpHelpersOps.callsBridgeToolNative({
    kind: "permissions",
    inputNamesServer: false,
    hasCommandLine: false,
    hasServerName: false,
    serverName: "",
    toolName: "",
    dynamicTools: [{ name: "openbot", tools: ["search", "read"] }],
    title: "openbot__search",
  }),
  true,
);
push(
  results,
  "runs-titled-tool",
  acpHelpersOps.runsTitledToolNative({
    title: "search: query",
    restoreHasUnbridged: false,
    dynamicTools: [{ name: "openbot", tools: ["search"] }],
  }),
  true,
);

push(
  results,
  "after-shown-tail",
  afterShownTailNative({
    shownText: "Hello",
    shownThought: "thinking",
    start: 0,
    updates: [
      { sessionUpdate: "agent_message_chunk", contentType: "text", text: "Hello" },
      { sessionUpdate: "agent_thought_chunk", contentType: "text", text: "thinking" },
      { sessionUpdate: "tool_call", contentType: "", text: "" },
    ],
  }),
  2,
);
push(
  results,
  "replayed-text",
  acpHelpersOps.replayedTextNative({
    updates: [
      { isChunk: true, isText: true, contentMessageId: "msg-1", text: "par" },
      { isChunk: true, isText: true, contentMessageId: "msg-1", text: "tial" },
      { isChunk: true, isText: true, contentMessageId: "msg-2", text: "other" },
    ],
    messageId: "msg-1",
  }),
  "partial",
);
const damagedError = new RequestError(-32603, "database disk image is malformed");
push(
  results,
  "is-unloadable-session",
  acpHelpersOps.isUnloadableSessionNative({
    isRequestError: true,
    code: -32603,
    method: "load",
    damagedMatches: true,
    unreadableMatches: false,
  }),
  isUnloadableSession(damagedError, "load"),
);
push(results, "acp-request-cause", acpRequestCauseNative(-32000, "unknown"), "authentication");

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
  throw new Error(`${report.failed} claude/acp helper case(s) differ. See ${join(outDir, "report.json")}`);
}
