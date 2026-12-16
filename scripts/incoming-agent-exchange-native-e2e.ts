import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { QueueDelivery } from "@openbot/contracts/ipc";
import { incomingAgentExchangeNative } from "../src/backend/conversation-merge-native";
import { incomingAgentExchange } from "../src/backend/conversation-snapshots";

const OUT = resolve(import.meta.dirname, "../.openbot-build/incoming-agent-exchange-native-e2e");

function libraryFile():
  | "openbot_conversation_merge.dll"
  | "libopenbot_conversation_merge.dylib"
  | "libopenbot_conversation_merge.so" {
  if (process.platform === "win32") return "openbot_conversation_merge.dll";
  if (process.platform === "darwin") return "libopenbot_conversation_merge.dylib";
  return "libopenbot_conversation_merge.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function delivery(overrides: Partial<QueueDelivery>): QueueDelivery {
  return {
    id: "delivery-1",
    messageId: "message-1",
    recipientAgentId: "agent-2",
    sender: { kind: "agent", agentId: "agent-1" },
    text: "hello",
    attachments: [],
    replyToMessageId: null,
    status: "completed",
    position: null,
    turnId: null,
    error: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

interface ExchangeCase {
  readonly name: string;
  readonly run: () => ReturnType<typeof incomingAgentExchange>;
}

const CASES: readonly ExchangeCase[] = [
  { name: "basic", run: () => incomingAgentExchange(delivery({}), "agent-1", undefined) },
  {
    name: "expects-reply-false",
    run: () => incomingAgentExchange(delivery({ expectsReply: false }), "agent-1", undefined),
  },
  {
    name: "expects-reply-true-omitted",
    run: () => incomingAgentExchange(delivery({ expectsReply: true }), "agent-1", undefined),
  },
  {
    name: "sender-task-present",
    run: () => incomingAgentExchange(delivery({}), "agent-1", "task-1"),
  },
  {
    name: "sender-task-empty-omitted",
    run: () => incomingAgentExchange(delivery({}), "agent-1", ""),
  },
  {
    name: "reply-present",
    run: () => incomingAgentExchange(delivery({ replyToMessageId: "message-0" }), "agent-1", undefined),
  },
];

function compare(entry: ExchangeCase): void {
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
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
  const configured = process.env.OPENBOT_CONVERSATION_MERGE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `conversation merge library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  const direct = incomingAgentExchangeNative(delivery({ expectsReply: false }), "agent-1", "task-9");
  let directPass =
    direct?.direction === "incoming" &&
    direct.expectsReply === false &&
    direct.senderTaskId === "task-9" &&
    direct.recipientAgentIds[0] === "agent-2";
  process.env.OPENBOT_CONVERSATION_MERGE_DISABLED = "1";
  directPass = directPass && incomingAgentExchangeNative(delivery({}), "agent-1", undefined) === null;
  delete process.env.OPENBOT_CONVERSATION_MERGE_DISABLED;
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
