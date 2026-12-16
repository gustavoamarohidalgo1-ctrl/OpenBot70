import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eventDecisionNative } from "../src/backend/channel-service-native";
import { operations as mailboxStoreOps } from "../src/backend/mailbox-store-native";
import { clearFlatBackgroundNative } from "../src/backend/workflows/flat-background-values-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-fiftysix-native-e2e");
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

const flatPixels = new Uint8Array(4 * 4 * 4);
for (let index = 0; index < flatPixels.length; index += 4) {
  flatPixels[index] = 10;
  flatPixels[index + 1] = 20;
  flatPixels[index + 2] = 30;
  flatPixels[index + 3] = 255;
}
push(
  results,
  "flat-clear",
  clearFlatBackgroundNative({
    pixelsBase64: Buffer.from(flatPixels).toString("base64"),
    width: 4,
    height: 4,
  }),
  { cleared: true, pixelsBase64: Buffer.alloc(64).toString("base64") },
);
push(
  results,
  "flat-too-small",
  clearFlatBackgroundNative({
    pixelsBase64: Buffer.from(flatPixels).toString("base64"),
    width: 2,
    height: 4,
  }),
  { cleared: false, pixelsBase64: null },
);
push(
  results,
  "serves-direct",
  mailboxStoreOps.turnServesNative({
    agentId: "a1",
    turnId: "t1",
    deliveries: [
      {
        recipientAgentId: "a1",
        turnId: "t1",
        status: "running",
        messageId: "m1",
        previousTurnIds: [],
        continuationTurnIds: [],
      },
    ],
    messages: [{ id: "m1", messaging: true, messagingReturn: false, senderKind: "user", senderAgentId: null }],
    sourceTurns: [],
  }),
  { serves: true },
);
push(
  results,
  "serves-recursive",
  mailboxStoreOps.turnServesNative({
    agentId: "a1",
    turnId: "t1",
    deliveries: [
      {
        recipientAgentId: "a1",
        turnId: "t1",
        status: "running",
        messageId: "m1",
        previousTurnIds: [],
        continuationTurnIds: [],
      },
      {
        recipientAgentId: "a2",
        turnId: "t9",
        status: "running",
        messageId: "m2",
        previousTurnIds: [],
        continuationTurnIds: [],
      },
    ],
    messages: [
      { id: "m1", messaging: false, messagingReturn: false, senderKind: "agent", senderAgentId: "a2" },
      { id: "m2", messaging: true, messagingReturn: false, senderKind: "user", senderAgentId: null },
    ],
    sourceTurns: [{ messageId: "m1", turnId: "t9" }],
  }),
  { serves: true },
);
push(
  results,
  "serves-none",
  mailboxStoreOps.turnServesNative({
    agentId: "a1",
    turnId: "t1",
    deliveries: [],
    messages: [],
    sourceTurns: [],
  }),
  { serves: false },
);
push(
  results,
  "finish-cancel",
  mailboxStoreOps.finishCancellationDecisionNative({
    cancelDelivery: true,
    editIdTruthy: true,
    outcomesPresent: true,
  }),
  {
    setCancelled: true,
    recordFinishedCancel: true,
    persistKind: "delivery.cancelled",
    rollbackEditId: "restore",
    rollbackOutcomes: "restore",
  },
);
push(
  results,
  "finish-edit",
  mailboxStoreOps.finishCancellationDecisionNative({
    cancelDelivery: false,
    editIdTruthy: false,
    outcomesPresent: false,
  }),
  {
    setCancelled: false,
    recordFinishedCancel: false,
    persistKind: "delivery.edit-finished",
    rollbackEditId: "delete",
    rollbackOutcomes: "delete",
  },
);
push(
  results,
  "event-conversation",
  eventDecisionNative({
    eventType: "conversation",
    runningTrue: false,
    channelPresent: false,
    loadedAgentMatches: false,
    originUnknown: false,
    latePresent: false,
    assignmentDeliveryId: null,
    sessionExternalId: null,
  }),
  { code: "conversation" },
);
push(
  results,
  "event-started-accepted",
  eventDecisionNative({
    eventType: "turn-started",
    runningTrue: false,
    channelPresent: true,
    loadedAgentMatches: false,
    originUnknown: false,
    latePresent: false,
    assignmentDeliveryId: "d1",
    sessionExternalId: "s1",
  }),
  { code: "startedAccepted" },
);
push(
  results,
  "event-completed-no-channel",
  eventDecisionNative({
    eventType: "turn-completed",
    runningTrue: false,
    channelPresent: false,
    loadedAgentMatches: false,
    originUnknown: false,
    latePresent: false,
    assignmentDeliveryId: null,
    sessionExternalId: null,
  }),
  { code: "completedNoChannel" },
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
  throw new Error(`${report.failed} misc sweep fiftysix case(s) differ. See ${join(outDir, "report.json")}`);
}
