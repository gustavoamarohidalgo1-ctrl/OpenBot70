import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { QueueDelivery } from "@openbot/contracts/ipc";
import { USER_LANGUAGE_LINE } from "../src/backend/agent/openbot-personality";
import { ROUTINE_NO_UPDATE_TOOL } from "../src/backend/agent/routine-quiet-runs";
import { nativeAdapter } from "../src/backend/native-request";

const { userFramedTeammateAllNative } = nativeAdapter("agent/user-framed-teammate").api;
const TEAMMATE_REQUEST_LANGUAGE_LINE =
  "Write user-visible lines (progress, questions) in your instructions' reply language, else the user's chat language. Keep the teammate result format.";

const RESULT_FORMAT =
  "Reply in three lines: Status: done | partial | blocked, Result: <concrete outcome>, Evidence: <file, test, command, or none>.";
function userFramedTeammateTextDecision(
  delivery: QueueDelivery,
  answer: "first" | "repeat" | null,
  senderAgentId: string,
  agentNames: ReadonlyMap<string, string>,
  displayText: string,
  steersQuietTurn: boolean,
): string {
  const native = userFramedTeammateAllNative({
    senderName: agentNames.get(senderAgentId) ?? senderAgentId,
    senderAgentId,
    answer,
    expectsReply: delivery.expectsReply !== false,
    steersQuietTurn,
    displayText,
    userLanguageLine: USER_LANGUAGE_LINE,
    teammateRequestLanguageLine: TEAMMATE_REQUEST_LANGUAGE_LINE,
    resultFormat: RESULT_FORMAT,
    routineNoUpdateTool: ROUTINE_NO_UPDATE_TOOL,
    messageId: delivery.messageId,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "user-framed-teammate-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
}

function withDisabled<T>(run: () => T): T {
  process.env.OPENBOT_USER_FRAMED_TEAMMATE_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_USER_FRAMED_TEAMMATE_DISABLED;
  }
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: Case[] = [
  {
    name: "framed-first",
    run: () =>
      userFramedTeammateTextDecision(
        {
          id: "d1",
          messageId: "m1",
          recipientAgentId: "agent-2",
          sender: { kind: "agent", agentId: "agent-1" },
          text: "Done.",
          attachments: [],
          replyToMessageId: null,
          status: "queued",
          position: null,
          turnId: null,
          error: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          expectsReply: true,
        },
        "first",
        "agent-1",
        new Map([["agent-1", "Ada"]]),
        "Done.",
        false,
      ),
    native: () =>
      userFramedTeammateAllNative({
        senderName: "Ada",
        senderAgentId: "agent-1",
        answer: "first",
        expectsReply: true,
        steersQuietTurn: false,
        displayText: "Done.",
        userLanguageLine: USER_LANGUAGE_LINE,
        teammateRequestLanguageLine: TEAMMATE_REQUEST_LANGUAGE_LINE,
        resultFormat:
          "Reply in three lines: Status: done | partial | blocked, Result: <concrete outcome>, Evidence: <file, test, command, or none>.",
        routineNoUpdateTool: "routine_no_update",
        messageId: "m1",
      }),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = withDisabled(() => entry.run());
  const native = entry.native();
  const wired = entry.run();
  const fallback = withDisabled(() => entry.run());
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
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
  throw new Error(
    `${report.failed} user-framed-teammate-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
