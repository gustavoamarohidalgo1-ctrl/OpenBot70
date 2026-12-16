import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  currentTeammatePromptsNative,
  taggedReferenceNative,
  userFramedTeammateTextNative,
} from "../src/backend/agent/delivery-prompts-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "delivery-framed-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: JSON.stringify(native) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
  });
}
check(
  "framed-first",
  userFramedTeammateTextNative({
    answer: "first",
    expectsReplyFalse: false,
    steersQuietTurn: false,
    senderName: "Ann",
    senderAgentId: "a1",
    messageId: "m1",
    displayText: "done it",
    userLanguageLine: "USER-LINE",
    teammateRequestLanguageLine: "REQ-LINE",
    resultFormat: "RESULT-FORMAT",
    routineNoUpdateTool: "routine_no_update",
  }),
  "Your teammate Ann (a1) answered your message through OpenBot:\ndone it\nGive the result to the user naturally, starting with the teammate's name. Send the teammate no acknowledgement; when the status is partial or blocked, finish or follow up the open part yourself.\nUSER-LINE",
);
check(
  "framed-request",
  userFramedTeammateTextNative({
    answer: "",
    expectsReplyFalse: false,
    steersQuietTurn: false,
    senderName: "Ann",
    senderAgentId: "a1",
    messageId: "m1",
    displayText: "please do x",
    userLanguageLine: "USER-LINE",
    teammateRequestLanguageLine: "REQ-LINE",
    resultFormat: "RESULT-FORMAT",
    routineNoUpdateTool: "routine_no_update",
  }),
  'Your teammate Ann (a1) sent you this request through OpenBot:\nplease do x\nDo it, then send the result to Ann with openbot.send_message: recipientAgentIds ["a1"], replyToMessageId "m1", expectsReply false. RESULT-FORMAT\nREQ-LINE',
);
check(
  "current-prompts",
  parseNative(
    currentTeammatePromptsNative(
      "Message from OpenBot teammate Ann (a1).\nMessage ID: m1\nSome preamble\n--- collaborator message ---\nhello there",
    ),
  ),
  [{ senderAgentId: "a1", messageId: "m1", replyToMessageId: null, expectsReply: true, text: "hello there" }],
);
check(
  "tagged-tab-repeat",
  taggedReferenceNative({
    kind: "tab",
    id: "7",
    name: "Docs",
    repeat: true,
    titleBase: "Docs",
    titleLimit: 80,
    detailLimit: 300,
    tabPresent: true,
    tabUrl: "https://example.com",
    threadPresent: false,
    threadState: null,
    detailBase: "",
    detailPresent: false,
  }),
  '"Docs"',
);
check(
  "tagged-thread",
  taggedReferenceNative({
    kind: "thread",
    id: "t9",
    name: "Chat",
    repeat: false,
    titleBase: "Chat",
    titleLimit: 80,
    detailLimit: 300,
    tabPresent: false,
    tabUrl: "",
    threadPresent: true,
    threadState: "running",
    detailBase: "working",
    detailPresent: true,
  }),
  '"Chat" (thread taskId t9, running: working)',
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
  throw new Error(`${report.failed} delivery framed case(s) differ. See ${join(outDir, "report.json")}`);
}
