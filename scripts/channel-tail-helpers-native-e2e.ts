import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { operations as channelGraphOps } from "../src/backend/channel-graph-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "channel-tail-helpers-native-e2e");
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

push(
  results,
  "without-folders",
  parsed(channelGraphOps.withoutFoldersNative({ id: "ch-1", name: "Team", folders: ["f1"] })),
  {
    id: "ch-1",
    name: "Team",
  },
);
push(results, "handoff-author", channelGraphOps.handoffAuthorIdNative("agent:", "a-9"), "agent:a-9");
push(results, "routing-short", channelGraphOps.routingRequestNative("hello routing", 20_000), "hello routing");
push(
  results,
  "routing-truncated",
  channelGraphOps.routingRequestNative("x".repeat(25_000), 20_000),
  `${"x".repeat(20_000)}\n\n[truncated]`,
);
push(
  results,
  "routing-failure-backend",
  channelGraphOps.routingFailureTextNative({
    isError: true,
    isFixed: true,
    hasProfileKey: false,
    hasBackendKey: true,
    message: sourceText("error.backend.channelLeadBusy"),
    leadFailedText: sourceText("error.backend.channelLeadFailed"),
  }),
  sourceText("error.backend.channelLeadBusy"),
);
push(
  results,
  "routing-failure-profile",
  channelGraphOps.routingFailureTextNative({
    isError: true,
    isFixed: true,
    hasProfileKey: true,
    hasBackendKey: false,
    message: "profile text",
    leadFailedText: sourceText("error.backend.channelLeadFailed"),
  }),
  sourceText("error.backend.channelLeadFailed"),
);
push(results, "holds-key", channelGraphOps.holdsKeyTokenNative("the key abcdefgh1234 here", "abcdefgh1234", 8), true);
push(results, "holds-key-short", channelGraphOps.holdsKeyTokenNative("abcdefgh1234", "abcd", 8), false);
push(results, "holds-key-embedded", channelGraphOps.holdsKeyTokenNative("xabcdefgh1234", "abcdefgh1234", 8), false);
push(results, "holds-key-dot", channelGraphOps.holdsKeyTokenNative("see abcdefgh1234.end", "abcdefgh1234", 8), false);
push(results, "settled-completed", channelGraphOps.settledNative("completed", false), true);
push(results, "settled-failed-reply", channelGraphOps.settledNative("failed", true), true);
push(results, "settled-failed-plain", channelGraphOps.settledNative("failed", false), false);
push(results, "terminal", channelGraphOps.terminalStateNative("cancelled"), true);
push(results, "terminal-running", channelGraphOps.terminalStateNative("running"), false);
push(results, "active", channelGraphOps.activeAssignmentNative("queued"), true);
push(results, "active-done", channelGraphOps.activeAssignmentNative("completed"), false);
push(results, "reserves-browser", channelGraphOps.reservesNative("browser"), true);
push(results, "reserves-workspace", channelGraphOps.reservesNative("workspace:/home/u/proj"), true);
push(results, "reserves-other", channelGraphOps.reservesNative("network"), false);
push(
  results,
  "late-result-id",
  channelGraphOps.lateResultIdNative("channel-result-asg-1-revision-2", "turn-7"),
  "channel-result-asg-1-revision-2-late-turn-7",
);
push(
  results,
  "candidate-assistant",
  channelGraphOps.channelCandidateNative({
    authorAssistant: true,
    hasQuestionPrompt: false,
    hasAttachments: false,
    hasSignInEvent: false,
    hasSettingLink: false,
  }),
  true,
);
push(
  results,
  "candidate-none",
  channelGraphOps.channelCandidateNative({
    authorAssistant: false,
    hasQuestionPrompt: false,
    hasAttachments: false,
    hasSignInEvent: false,
    hasSettingLink: false,
  }),
  false,
);

const tasks = [
  { id: "t1", parentTaskId: null, state: "waiting", title: "root" },
  { id: "t2", parentTaskId: "t1", state: "running", title: "child" },
  { id: "t3", parentTaskId: "t2", state: "running", title: "grandchild" },
];
push(results, "late-parent", parsed(channelGraphOps.lateResultParentNative(tasks, "t3")), tasks[1]);
push(results, "late-parent-none", channelGraphOps.lateResultParentNative(tasks, "t1"), "null");
const pausedTasks = [
  { id: "t1", parentTaskId: null, state: "paused", title: "root" },
  { id: "t2", parentTaskId: "t1", state: "running", title: "child" },
];
push(results, "late-parent-paused", channelGraphOps.lateResultParentNative(pausedTasks, "t2"), "null");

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
  throw new Error(`${report.failed} channel tail case(s) differ. See ${join(outDir, "report.json")}`);
}
