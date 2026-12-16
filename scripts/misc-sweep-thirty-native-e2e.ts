import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpAgentCheckOps } from "../src/backend/acp-agent-check-native";
import { operations as channelGraphOps, dispatchOrderNative } from "../src/backend/channel-graph-native";
import { operations as channelStoreOps } from "../src/backend/channel-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-thirty-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(
  results,
  "snapshot-from-daemon",
  acpAgentCheckOps.snapshotFromDaemonNative({
    options: [
      { id: "mode", name: "Mode", type: "boolean", currentValue: true },
      {
        id: "model",
        name: "Model",
        description: "Pick one",
        type: "select",
        currentValue: "m1",
        options: [{ value: "m1", name: "Model 1" }, { value: "m2", name: "Model 2", group: "G" }, { bad: true }],
      },
      { bad: true },
    ],
  }),
  {
    options: [
      { id: "mode", name: "Mode", type: "boolean", currentValue: true },
      {
        id: "model",
        name: "Model",
        description: "Pick one",
        type: "select",
        currentValue: "m1",
        options: [
          { value: "m1", name: "Model 1" },
          { value: "m2", name: "Model 2", group: "G" },
        ],
      },
    ],
  },
);
push(
  results,
  "typed-address",
  channelGraphOps.typedAddressNative({
    eligible: ["a1", "a2"],
    agents: [
      { id: "a1", name: "Ada" },
      { id: "a2", name: "Ada Lovelace" },
      { id: "a3", name: "Bob" },
    ],
    text: "@Ada Lovelace and @Bob hi",
  }),
  ["a2"],
);
push(
  results,
  "typed-address-short",
  channelGraphOps.typedAddressNative({
    eligible: ["a1", "a2"],
    agents: [
      { id: "a1", name: "Ada" },
      { id: "a2", name: "Ada Lovelace" },
    ],
    text: "@Ada, hello",
  }),
  ["a1"],
);
push(
  results,
  "dispatch-order",
  dispatchOrderNative([
    { running: false, answersPerson: false, queued: true },
    { running: false, answersPerson: true, queued: true },
    { running: true, answersPerson: false, queued: true },
  ]),
  [1, 0, 2],
);
push(
  results,
  "dispatch-order-running-first",
  dispatchOrderNative([
    { running: true, answersPerson: true, queued: true },
    { running: false, answersPerson: true, queued: true },
  ]),
  [0, 1],
);
push(
  results,
  "skipped-tasks",
  channelGraphOps.skippedTasksNative({
    taskId: "t1",
    requestMessageId: "req1",
    assignedIds: ["t2"],
    tasks: [
      { error: "x", id: "t1", requestMessageId: "req1", revision: 2, state: "running" },
      { error: null, id: "t2", requestMessageId: "req1", revision: 0, state: "queued" },
      { error: null, id: "t3", requestMessageId: "req1", revision: 5, state: "waiting" },
      { error: null, id: "t4", requestMessageId: "other", revision: 1, state: "queued" },
    ],
  }),
  [
    { error: null, id: "t1", requestMessageId: "req1", revision: 3, state: "cancelled" },
    { error: null, id: "t3", requestMessageId: "req1", revision: 6, state: "cancelled" },
  ],
);
push(
  results,
  "seen-dependencies",
  channelStoreOps.withSeenDependenciesNative({
    assignments: [
      { taskId: "dep", awaitedTaskIds: [] },
      { taskId: "main", awaitedTaskIds: ["dep", "ghost"] },
    ],
    tasks: [
      { dependencies: ["dep", "ghost"], id: "main", state: "waiting" },
      { dependencies: [], id: "dep", state: "running" },
    ],
  }),
  [
    { dependencies: ["dep", "ghost"], id: "main", state: "waiting", seenDependencies: ["dep", "ghost"] },
    { dependencies: [], id: "dep", state: "running" },
  ],
);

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
  throw new Error(`${report.failed} misc sweep thirty case(s) differ. See ${join(outDir, "report.json")}`);
}
