import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { operations as drainSchedulerOps, scheduler } from "../src/backend/agent/drain-scheduler-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/drain-scheduler-native-e2e");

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

function directChecks(): void {
  const messaging = "\u0001messaging";
  const channel = "\u0001channel:canal-ñ";
  check("lane-key-roundtrip-and-exact-owner", () => {
    const shape = {
      agentId: "text",
      taskId: "nullableText",
      key: "text",
      ownTaskId: "nullableText",
      channelId: "nullableText",
      messaging: "boolean",
    } as const;
    const agentId = "a";
    const keys = [null, messaging, channel, "t\0part"].map((taskId) => {
      const lane = scheduler.shape({ op: "laneProfile", agentId, taskId }, shape);
      assert.ok(lane);
      assert.equal(lane.key, drainSchedulerOps.laneKeyNative(agentId, taskId));
      assert.equal(lane.messaging, taskId === messaging);
      assert.equal(lane.channelId, taskId === channel ? "canal-ñ" : null);
      assert.equal(lane.ownTaskId, taskId === "t\0part" ? taskId : null);
      assert.deepEqual(scheduler.shape({ op: "laneProfile", key: lane.key }, shape), lane);
      return lane.key;
    });
    assert.deepEqual(scheduler.select("strings", { op: "ownedKeys", agentId, keys: ["a2", ...keys, "aa\0t"] }), keys);
  });
  check("delivery-batch-and-session-routing", () => {
    const plan = (sender: string, taskId: string | null, continuation = false, routineThread = false) => {
      const input = {
        agentId: "a",
        taskId,
        deliveryTaskId: taskId === "task" ? taskId : null,
        channelDelivery: taskId === channel,
        messagingDelivery: taskId === messaging,
        sender,
        continuation,
        routineThread,
      };
      const result = scheduler.shape(
        { op: "deliveryPlan", ...input },
        {
          ownSession: "boolean",
          includeReplies: "boolean",
          includeUsers: "boolean",
          startWithLater: "boolean",
          holdRefresh: "boolean",
          needsExecution: "boolean",
          canWake: "boolean",
        },
      );
      assert.ok(result);
      assert.equal(result.ownSession, scheduler.select("boolean", { op: "ownSession", ...input }));
      return result;
    };
    assert.deepEqual(plan("user", null), {
      ownSession: false,
      includeReplies: false,
      includeUsers: true,
      startWithLater: true,
      holdRefresh: false,
      needsExecution: false,
      canWake: true,
    });
    assert.equal(plan("agent", null).includeReplies, true);
    assert.equal(plan("agent", null).startWithLater, false);
    assert.equal(plan("agent", null, true).includeReplies, false);
    assert.equal(plan("agent", null, true).startWithLater, true);
    assert.equal(plan("agent", null, true).canWake, false);
    assert.equal(plan("agent", channel).includeReplies, false);
    assert.equal(plan("agent", channel).holdRefresh, true);
    assert.equal(plan("agent", messaging).includeReplies, true);
    assert.equal(plan("agent", messaging).includeUsers, false);
    assert.equal(plan("agent", messaging).holdRefresh, false);
    assert.equal(plan("routine", null).ownSession, true);
    assert.equal(plan("routine", null).includeUsers, false);
    assert.equal(plan("routine", messaging).ownSession, false);
    assert.equal(plan("routine", channel).ownSession, false);
    assert.equal(plan("routine", "task").ownSession, false);
    assert.equal(plan("routine", "task", false, true).ownSession, true);
    assert.equal(plan("user", "task").needsExecution, true);
    assert.equal(plan("user", "task").canWake, false);
  });
  check("stalled-start-ownership-and-recovery", () => {
    const pending = { status: "starting", sameAttempt: true, turnId: null };
    const deliveries = [
      { ...pending, id: "queued", status: "queued" },
      { ...pending, id: "pending" },
      { ...pending, id: "confirmed", turnId: "turn" },
      { ...pending, id: "newer", sameAttempt: false },
      { ...pending, id: "unconfirmed", unconfirmed: true },
      { id: "missing", sameAttempt: true },
    ];
    assert.deepEqual(
      scheduler.shape({ op: "stalledStarts", deliveries }, { unstarted: "strings", forget: "strings" }),
      { unstarted: ["pending"], forget: ["queued", "confirmed", "unconfirmed", "missing"] },
    );
    assert.equal(drainSchedulerOps.stalledStartWaitNative(5, 10), 299995);
    assert.equal(drainSchedulerOps.stalledStartWaitNative(5, 300006), 0);
    const decide = drainSchedulerOps.stalledStartDecisionNative;
    assert.equal(decide(true, 1, false, false, false), "stop");
    assert.equal(decide(false, 0, false, false, false), "break");
    assert.equal(decide(false, 1, true, true, false), "wait");
    assert.equal(decide(false, 1, false, false, true), "wait");
    assert.equal(decide(false, 1, true, false, false), "settle-ended");
    assert.equal(decide(false, 1, false, false, false), "settle-unstarted");
    assert.equal(drainSchedulerOps.firstStartPlanNative(false, true, true), "compaction");
    assert.equal(drainSchedulerOps.firstStartPlanNative(false, false, true), "recover");
    assert.equal(drainSchedulerOps.firstStartPlanNative(true, false, true), "throw");
  });
  check("lane-order-and-drain-owners", () => {
    const keys = scheduler.select("strings", {
      op: "laneKeys",
      messagingLane: "M",
      agents: [
        { agentId: "a", tasks: ["t1", "t2"], channels: ["c"] },
        { agentId: "b", tasks: [], channels: [] },
      ],
    });
    assert.deepEqual(keys, ["a", "a\0M", "a\0t1", "a\0t2", "a\0c", "b", "b\0M"]);
    assert.deepEqual(scheduler.select("strings", { op: "laneOwners", keys }), ["a", "b"]);
    assert.deepEqual(scheduler.select("strings", { op: "laneOwners", keys: ["b\0M", "a", "b"] }), ["b", "a"]);
  });
  type LaneState = {
    taskId?: string | null;
    ownTaskPresent?: boolean;
    ownTaskClosed?: boolean;
    channelIdPresent?: boolean;
    busyTasks?: string[];
    busyChannels?: string[];
    busyChats?: (string | null)[];
    oneTurn?: boolean;
    agentClientChanging?: boolean;
    laneTurnActive?: boolean;
    settingsHold?: boolean;
    taskThreadId?: string | null;
    channelId?: string | null;
    entries?: { publicThreadId: string; channel?: string; messaging?: boolean; taskThread?: boolean }[];
  };
  const hold = (fields: LaneState) =>
    scheduler.select("nullableText", {
      op: "laneHold",
      taskId: "t",
      ownTaskPresent: true,
      taskLimit: 2,
      busyTasks: [],
      busyChannels: [],
      busyChats: [],
      ...fields,
    });
  check("compaction-only-blocks-its-own-lane", () => {
    const entries: NonNullable<LaneState["entries"]> = [
      { publicThreadId: "c", channel: "canal-ñ" },
      { publicThreadId: "m", messaging: true },
      { publicThreadId: "t", taskThread: true },
    ];
    assert.equal(hold({ entries, taskId: null, ownTaskPresent: false }), null);
    assert.equal(hold({ entries, taskId: channel, channelId: "canal-ñ" }), "compaction");
    assert.equal(hold({ entries, taskId: messaging }), "compaction");
    assert.equal(hold({ entries, taskThreadId: "t" }), "compaction");
    assert.equal(hold({ entries, taskThreadId: "other" }), null);
    assert.equal(hold({ entries, taskThreadId: "t", settingsHold: true }), "session-settings");
    entries.push({ publicThreadId: "main" });
    assert.equal(hold({ entries, taskId: null, ownTaskPresent: false }), "compaction");
    assert.equal(scheduler.select("boolean", { op: "compactionHolds", taskId: null, entries }), true);
  });
  check("task-and-channel-capacity", () => {
    assert.equal(hold({ busyTasks: ["t", "u"], busyChannels: ["c"] }), null);
    assert.equal(hold({ busyTasks: ["u"], busyChannels: ["c", "d"] }), "task-limit");
    assert.equal(hold({ busyTasks: ["u", "v"], ownTaskClosed: true }), "task-closed");
    const channel = { taskId: "c", channelIdPresent: true, ownTaskPresent: false, busyTasks: ["t"] };
    assert.equal(hold({ ...channel, busyChannels: ["c"] }), null);
    assert.equal(hold({ ...channel, busyChannels: ["c", "d"] }), "channel-turn");
    assert.equal(scheduler.select("number", { op: "channelTurnLimit", taskLimit: 2, busyTasks: ["u", "v"] }), 1);
    assert.equal(scheduler.select("number", { op: "channelTurnLimit", taskLimit: 4, busyTasks: ["u"] }), 3);
  });
  check("hold-priority-and-release", () => {
    const blocked = { oneTurn: true, agentClientChanging: true, busyChats: [null], busyTasks: ["t"] };
    assert.equal(hold(blocked), "one-turn");
    assert.equal(hold({ ...blocked, laneTurnActive: true }), "active-turn");
    assert.equal(hold({ ...blocked, laneTurnActive: true, settingsHold: true }), "session-settings");
    assert.equal(hold({ ...blocked, oneTurn: false }), "agent-client-changing");
    assert.equal(hold({ ...blocked, busyChats: [] }), null);
    assert.equal(hold({ taskId: null, ownTaskPresent: false, oneTurn: true, busyChats: [null] }), null);
    assert.equal(hold({ taskId: null, ownTaskPresent: false, oneTurn: true, busyChats: ["M"] }), "one-turn");
  });
  check("report-senders", () => {
    const requests = [
      { hasReply: true, senderIds: ["answered"] },
      { heldByTask: true, senderIds: ["held"] },
      { senderIds: ["a", "b"] },
      { senderIds: ["b", "c"] },
    ];
    const senders = (busy: boolean) =>
      scheduler.shape({ op: "taskReportWaiting", guardsPass: true, busy, requests }, { senderIds: "strings" })
        ?.senderIds;
    assert.deepEqual(senders(false), ["a", "b", "c"]);
    assert.deepEqual(senders(true), []);
  });
  check("lanes", () => {
    assert.strictEqual(
      drainSchedulerOps.laneTaskIdNative({ taskId: "task-1", messagingLane: "M", hasChannel: false }),
      "task-1",
    );
    assert.strictEqual(
      drainSchedulerOps.laneTaskIdNative({ taskId: "M", messagingLane: "M", hasChannel: false }),
      null,
    );
    assert.strictEqual(
      drainSchedulerOps.laneTaskIdNative({ taskId: "c1", messagingLane: "M", hasChannel: true }),
      null,
    );
    assert.strictEqual(
      drainSchedulerOps.laneTaskIdNative({ taskId: null, messagingLane: "M", hasChannel: false }),
      null,
    );
    assert.strictEqual(drainSchedulerOps.laneKeyNative("a1", null), "a1");
    assert.strictEqual(drainSchedulerOps.laneKeyNative("a1", "t1"), "a1\u0000t1");
    assert.deepStrictEqual(drainSchedulerOps.laneOfNative("a1\u0000t1"), { agentId: "a1", taskId: "t1" });
    assert.deepStrictEqual(drainSchedulerOps.laneOfNative("a1"), { agentId: "a1", taskId: null });
  });
  check("service-tier", () => {
    assert.deepStrictEqual(
      drainSchedulerOps.serviceTierNative({
        fastMode: false,
        provider: "codex",
        modelFound: false,
        modelFastTier: null,
        modelUltrafastTier: null,
        ultrafast: false,
      }),
      { kind: "tier", tier: null },
    );
    assert.deepStrictEqual(
      drainSchedulerOps.serviceTierNative({
        fastMode: true,
        provider: "claude",
        modelFound: true,
        modelFastTier: "fast",
        modelUltrafastTier: "ultra",
        ultrafast: true,
      }),
      { kind: "tier", tier: "ultra" },
    );
    assert.deepStrictEqual(
      drainSchedulerOps.serviceTierNative({
        fastMode: null,
        provider: "codex",
        modelFound: true,
        modelFastTier: "fast",
        modelUltrafastTier: null,
        ultrafast: false,
      }),
      { kind: "tier", tier: null },
    );
    assert.deepStrictEqual(
      drainSchedulerOps.serviceTierNative({
        fastMode: null,
        provider: "claude",
        modelFound: true,
        modelFastTier: "fast",
        modelUltrafastTier: null,
        ultrafast: false,
      }),
      { kind: "empty", tier: null },
    );
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_NATIVE_REQUEST_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `drain scheduler library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_DRAIN_SCHEDULER_DISABLED = "1";
  const disabledUndefined =
    drainSchedulerOps.laneTaskIdNative({ taskId: null, messagingLane: "M", hasChannel: false }) === undefined &&
    drainSchedulerOps.laneKeyNative("a", null) === undefined &&
    drainSchedulerOps.laneOfNative("a") === undefined &&
    drainSchedulerOps.serviceTierNative({
      fastMode: null,
      provider: "codex",
      modelFound: false,
      modelFastTier: null,
      modelUltrafastTier: null,
      ultrafast: false,
    }) === undefined;
  delete process.env.OPENBOT_DRAIN_SCHEDULER_DISABLED;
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
