import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { QUEUE_DELIVERY_STATUSES, type QueueDelivery } from "@openbot/contracts/ipc";
import { steerNoteFor } from "../src/backend/agent/queue-controls";
import { steerDeliveryNative, steerNoteKindNative, steerRouteNative } from "../src/backend/agent/queue-controls-native";
import type { AgentProvider } from "../src/backend/agent-client";

const OUT = resolve(import.meta.dirname, "../.openbot-build/queue-controls-parity-e2e");

function libraryFile():
  | "openbot_queue_controls.dll"
  | "libopenbot_queue_controls.dylib"
  | "libopenbot_queue_controls.so" {
  if (process.platform === "win32") return "openbot_queue_controls.dll";
  if (process.platform === "darwin") return "libopenbot_queue_controls.dylib";
  return "libopenbot_queue_controls.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Sender = QueueDelivery["sender"];

interface ParityCase {
  readonly name: string;
  readonly provider: AgentProvider;
  readonly sender: Sender;
  readonly text: string;
}

const USER: Sender = { kind: "user" };
const AGENT: Sender = { kind: "agent", agentId: "agent-2" };
const ROUTINE: Sender = {
  kind: "routine",
  routineId: "routine-1",
  runId: "run-1",
  routineName: "Daily",
  scheduledFor: "2026-01-01T00:00:00.000Z",
};

const CASES: readonly ParityCase[] = [
  { name: "claude-user", provider: "claude", sender: USER, text: "hello" },
  { name: "grok-agent", provider: "grok", sender: AGENT, text: "hello" },
  { name: "codex-user", provider: "codex", sender: USER, text: "hello" },
  { name: "codex-user-slash", provider: "codex", sender: USER, text: "/compact" },
  { name: "codex-user-empty", provider: "codex", sender: USER, text: "" },
  { name: "codex-user-indented-slash", provider: "codex", sender: USER, text: " /compact" },
  { name: "codex-agent", provider: "codex", sender: AGENT, text: "hello" },
  { name: "codex-agent-slash", provider: "codex", sender: AGENT, text: "/note" },
  { name: "codex-routine", provider: "codex", sender: ROUTINE, text: "hello" },
  { name: "opencode-user", provider: "opencode", sender: USER, text: "hello" },
];

function compare(entry: ParityCase): void {
  process.env.OPENBOT_QUEUE_CONTROLS_DISABLED = "1";
  const expected = steerNoteFor(entry.provider, entry.sender, entry.text);
  delete process.env.OPENBOT_QUEUE_CONTROLS_DISABLED;
  const native = steerNoteFor(entry.provider, entry.sender, entry.text);
  process.env.OPENBOT_QUEUE_CONTROLS_DISABLED = "1";
  const fallback = steerNoteFor(entry.provider, entry.sender, entry.text);
  delete process.env.OPENBOT_QUEUE_CONTROLS_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name: entry.name, pass });
}

function checkSteerTarget(): void {
  const active = {
    activeTurnId: "turn-🐈-é",
    expectedTurnId: "turn-🐈-é",
    hasTaskThread: false,
    hasRoutineSession: false,
    activeSessionIsRoutine: null,
  };
  const task = { ...active, hasTaskThread: true };
  const routine = { ...task, hasRoutineSession: true };
  const check = (name: string, actual: string | undefined, expected: string) => {
    results.push({ name, pass: actual === expected });
  };
  check("agent-thread", steerRouteNative(active), "agent");
  check("task-thread", steerRouteNative(task), "task");
  check("routine-before-turn-binding", steerRouteNative(routine), "routine");
  check("active-routine", steerRouteNative({ ...routine, activeSessionIsRoutine: true }), "routine");
  check("task-after-routine", steerRouteNative({ ...routine, activeSessionIsRoutine: false }), "task");
  check(
    "agent-after-routine",
    steerRouteNative({ ...active, hasRoutineSession: true, activeSessionIsRoutine: false }),
    "agent",
  );
  check("idle", steerRouteNative({ ...routine, activeTurnId: null }), "turnChanged");
  check("empty-turn", steerRouteNative({ ...active, activeTurnId: "", expectedTurnId: "" }), "turnChanged");
  check("replaced-turn", steerRouteNative({ ...routine, expectedTurnId: "turn-🐈-e\u0301" }), "turnChanged");

  const owner = "agent-é";
  const queued = { recipientAgentId: owner, status: "queued" } as const;
  check("channel-task", steerDeliveryNative(owner, true, undefined), "channel");
  check("missing-delivery", steerDeliveryNative(owner, false, undefined), "unavailable");
  check("different-agent", steerDeliveryNative("agent-e\u0301", false, queued), "unavailable");
  for (const status of QUEUE_DELIVERY_STATUSES) {
    const outcome = steerDeliveryNative(owner, false, { recipientAgentId: owner, status });
    check(`delivery-${status}`, outcome, status === "queued" ? "queued" : "unavailable");
  }
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_QUEUE_CONTROLS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `queue controls library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);
  checkSteerTarget();

  assert.equal(steerNoteKindNative("codex", USER, "hello"), "user");
  assert.equal(steerNoteKindNative("claude", AGENT, "hello"), "none");
  assert.equal(steerNoteKindNative("codex", USER, "/compact"), "none");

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
