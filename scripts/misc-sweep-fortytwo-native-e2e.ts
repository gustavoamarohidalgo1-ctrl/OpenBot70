import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpAgentCheckOps } from "../src/backend/acp-agent-check-native";
import { operations as codexDaemonOps } from "../src/backend/codex-daemon-native";
import { operations as museDaemonClientOps } from "../src/backend/muse-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-fortytwo-native-e2e");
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
  "daemon-line-notification",
  museDaemonClientOps.handleDaemonLineNative({
    parseOk: true,
    isRecord: true,
    eventType: "notification",
    paramsIsRecord: true,
    methodIsString: true,
    chunkIsString: false,
    messageIsString: false,
    serverRequestShapeOk: false,
    idIsNumber: false,
    hasPending: false,
    errorShaped: false,
    errorIsRecord: false,
  }),
  "notification",
);
push(
  results,
  "daemon-line-resolve",
  museDaemonClientOps.handleDaemonLineNative({
    parseOk: true,
    isRecord: true,
    eventType: null,
    paramsIsRecord: false,
    methodIsString: false,
    chunkIsString: false,
    messageIsString: false,
    serverRequestShapeOk: false,
    idIsNumber: true,
    hasPending: true,
    errorShaped: false,
    errorIsRecord: false,
  }),
  "resolve",
);
push(
  results,
  "approval-profile-selected",
  acpAgentCheckOps.approvalProfileNative({
    mediaGeneration: true,
    permitted: true,
    allowOptionId: "opt-1",
    heldPresent: true,
  }),
  { outcome: "selected", optionId: "opt-1", refusedTool: false },
);
push(
  results,
  "approval-profile-cancelled",
  acpAgentCheckOps.approvalProfileNative({
    mediaGeneration: false,
    permitted: false,
    allowOptionId: null,
    heldPresent: true,
  }),
  { outcome: "cancelled", optionId: null, refusedTool: true },
);
push(results, "thought-start", acpAgentCheckOps.thoughtActionNative(false), "start");
push(results, "thought-delta", acpAgentCheckOps.thoughtActionNative(true), "delta");
push(results, "complete-thought", acpAgentCheckOps.completeThoughtNative(true), true);
push(results, "complete-thought-no", acpAgentCheckOps.completeThoughtNative(false), false);
push(
  results,
  "fail-daemon-stop",
  codexDaemonOps.failDaemonNative({ alreadyExited: false, hasChild: true, stopping: false }),
  "stop",
);
push(
  results,
  "fail-daemon-ignore",
  codexDaemonOps.failDaemonNative({ alreadyExited: true, hasChild: true, stopping: false }),
  "ignore",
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
  throw new Error(`${report.failed} misc sweep fortytwo case(s) differ. See ${join(outDir, "report.json")}`);
}
