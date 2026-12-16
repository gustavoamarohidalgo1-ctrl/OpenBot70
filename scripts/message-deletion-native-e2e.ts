import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationMessage, QueueDeliveryStatus } from "@openbot/contracts/ipc";
import {
  type MessageDeletionGuard,
  type MessageDeletionGuardInput,
  messageDeletionGuardNative,
} from "../src/backend/agent/message-deletion-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "message-deletion-native-e2e");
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

let counter = 0;
function msg(extra: Partial<ConversationMessage> = {}): ConversationMessage {
  counter += 1;
  return {
    id: `m${counter}`,
    author: "assistant",
    text: "text",
    createdAt: "2026-12-01T00:00:00.000Z",
    status: "completed",
    ...extra,
  };
}

function expectedGuard(input: MessageDeletionGuardInput): MessageDeletionGuard {
  const message = input.message;
  const sentBy =
    message.author === "user" && message.source !== "routine" && (message.senderMember?.id ?? null) === input.memberId;
  if (!input.deleteAny && !sentBy) return "forbidden";
  const active = (status: string | undefined): boolean =>
    status === "queued" || status === "starting" || status === "running";
  const busy =
    message.status === "streaming" ||
    (input.activeTurnId !== null && message.turnId === input.activeTurnId) ||
    (message.delivery !== undefined && active(message.delivery.status)) ||
    (input.mailboxDeliveryStatus !== null && active(input.mailboxDeliveryStatus));
  return busy ? "busy" : "ok";
}

interface GuardCase {
  readonly name: string;
  readonly input: MessageDeletionGuardInput;
  readonly nativeExpected: boolean;
}

function delivery(status: QueueDeliveryStatus) {
  return { id: "d1", status, position: 0 };
}

const cases: GuardCase[] = [
  {
    name: "delete-any-assistant",
    input: { deleteAny: true, memberId: null, message: msg(), activeTurnId: null, mailboxDeliveryStatus: null },
    nativeExpected: true,
  },
  {
    name: "own-user-message",
    input: {
      deleteAny: false,
      memberId: "m1",
      message: msg({ author: "user", source: "user", senderMember: { id: "m1", name: "Bea" } }),
      activeTurnId: null,
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "other-member-forbidden",
    input: {
      deleteAny: false,
      memberId: "m1",
      message: msg({ author: "user", source: "user", senderMember: { id: "m2", name: "Bo" } }),
      activeTurnId: null,
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "routine-source-forbidden",
    input: {
      deleteAny: false,
      memberId: "m1",
      message: msg({ author: "user", source: "routine", senderMember: { id: "m1", name: "Bea" } }),
      activeTurnId: null,
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "null-member-both",
    input: {
      deleteAny: false,
      memberId: null,
      message: msg({ author: "user", source: "user" }),
      activeTurnId: null,
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "sender-present-member-null",
    input: {
      deleteAny: false,
      memberId: null,
      message: msg({ author: "user", source: "user", senderMember: { id: "m1", name: "Bea" } }),
      activeTurnId: null,
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "forbidden-beats-busy",
    input: {
      deleteAny: false,
      memberId: "m1",
      message: msg({ status: "streaming" }),
      activeTurnId: null,
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "streaming-busy",
    input: {
      deleteAny: true,
      memberId: null,
      message: msg({ status: "streaming" }),
      activeTurnId: null,
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "active-turn-busy",
    input: {
      deleteAny: true,
      memberId: null,
      message: msg({ turnId: "t1" }),
      activeTurnId: "t1",
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "other-turn-not-busy",
    input: {
      deleteAny: true,
      memberId: null,
      message: msg({ turnId: "t2" }),
      activeTurnId: "t1",
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "delivery-queued-busy",
    input: {
      deleteAny: true,
      memberId: null,
      message: msg({ delivery: delivery("queued") }),
      activeTurnId: null,
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "delivery-completed-not-busy",
    input: {
      deleteAny: true,
      memberId: null,
      message: msg({ delivery: delivery("completed") }),
      activeTurnId: null,
      mailboxDeliveryStatus: null,
    },
    nativeExpected: true,
  },
  {
    name: "mailbox-running-busy",
    input: {
      deleteAny: true,
      memberId: null,
      message: msg(),
      activeTurnId: null,
      mailboxDeliveryStatus: "running",
    },
    nativeExpected: true,
  },
  {
    name: "failed-status-not-busy",
    input: {
      deleteAny: true,
      memberId: null,
      message: msg({ status: "failed" }),
      activeTurnId: null,
      mailboxDeliveryStatus: "failed",
    },
    nativeExpected: true,
  },
  {
    name: "nonascii-sender-fallback",
    input: {
      deleteAny: false,
      memberId: "café",
      message: msg({ author: "user", source: "user", senderMember: { id: "café", name: "Bea" } }),
      activeTurnId: null,
      mailboxDeliveryStatus: null,
    },
    nativeExpected: false,
  },
];

for (const entry of cases) {
  const expected = expectedGuard(entry.input);
  const native = messageDeletionGuardNative(entry.input);
  record(entry.name, entry.nativeExpected ? native === expected : native === undefined, native !== undefined);
}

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
  throw new Error(`${report.failed} message deletion case(s) differ. See ${join(outDir, "report.json")}`);
}
