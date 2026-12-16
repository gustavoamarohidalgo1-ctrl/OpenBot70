import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as attentionRegistryOps } from "../src/backend/agent/attention-registry-native";
import { acknowledgeRequestNative } from "../src/backend/agent/openbot-tool-router-native";
import { operations as providerRuntimeOps } from "../src/backend/agent/provider-runtime-native";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-thirtynine-native-e2e");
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
  "handle-line-notification",
  claudeHelpersOps.handleLineNative({
    parseOk: true,
    isRecord: true,
    eventType: "notification",
    paramsIsRecord: true,
    methodIsString: true,
    messageIsString: false,
    callbackShapeOk: false,
    threadExitShapeOk: false,
    stopping: false,
    idIsNumber: false,
    hasPending: false,
    errorIsRecord: false,
  }),
  "notification",
);
push(
  results,
  "handle-line-resolve",
  claudeHelpersOps.handleLineNative({
    parseOk: true,
    isRecord: true,
    eventType: null,
    paramsIsRecord: false,
    methodIsString: false,
    messageIsString: false,
    callbackShapeOk: false,
    threadExitShapeOk: false,
    stopping: false,
    idIsNumber: true,
    hasPending: true,
    errorIsRecord: false,
  }),
  "resolve",
);
push(
  results,
  "handle-line-ignore",
  claudeHelpersOps.handleLineNative({
    parseOk: false,
    isRecord: false,
    eventType: null,
    paramsIsRecord: false,
    methodIsString: false,
    messageIsString: false,
    callbackShapeOk: false,
    threadExitShapeOk: false,
    stopping: false,
    idIsNumber: false,
    hasPending: false,
    errorIsRecord: false,
  }),
  "ignore",
);
push(
  results,
  "pool-members",
  providerRuntimeOps.poolMembersNative({
    members: [
      { accountId: "default", windowsPresent: true, namesModels: true, primary: { usedPercent: 10 }, secondary: null },
      { accountId: "acc-b", windowsPresent: false, namesModels: true, primary: null, secondary: null },
    ],
    leftOut: [],
    removingFlags: [false, false],
  }),
  [{ accountId: "default", reading: { primary: { usedPercent: 10 }, secondary: null } }],
);
push(
  results,
  "ack-request-plan-off",
  acknowledgeRequestNative({
    hasAgent: true,
    quickAckEnabled: false,
    hasMessagingLink: false,
    requestedOnlyByTeammates: false,
    parseOk: true,
    specPresent: true,
  }),
  "no-plan",
);
push(
  results,
  "ack-request-proceed",
  acknowledgeRequestNative({
    hasAgent: true,
    quickAckEnabled: true,
    hasMessagingLink: false,
    requestedOnlyByTeammates: false,
    parseOk: true,
    specPresent: true,
  }),
  "proceed",
);
push(
  results,
  "surface-prompt-empty",
  attentionRegistryOps.surfacePromptNative({
    hasThreadId: true,
    hasTurnId: true,
    hasAgentId: true,
    questionsValid: false,
    messagingThread: false,
    messagingRequestTurn: false,
  }),
  "empty",
);
push(
  results,
  "surface-prompt-proceed",
  attentionRegistryOps.surfacePromptNative({
    hasThreadId: true,
    hasTurnId: true,
    hasAgentId: true,
    questionsValid: true,
    messagingThread: false,
    messagingRequestTurn: false,
  }),
  "proceed",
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
  throw new Error(`${report.failed} misc sweep thirtynine case(s) differ. See ${join(outDir, "report.json")}`);
}
