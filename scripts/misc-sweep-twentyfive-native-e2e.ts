import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isOpenCodeAttemptRetryNative, openCodeRetryUpdateNative } from "../src/backend/acp-flavor-opencode-native";
import { operations as attentionRegistryOps } from "../src/backend/agent/attention-registry-native";
import { onlyRequesterNative } from "../src/backend/agent/client-browser-tools-native";
import { operations as providerRuntimeOps } from "../src/backend/agent/provider-runtime-native";
import { normalizeMarketplaceSourceNative } from "../src/backend/agent-store-native";
import { operations as opencodeConfigOps } from "../src/backend/opencode-config-native";
import { operations as providerDriversOps } from "../src/backend/provider-drivers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-twentyfive-native-e2e");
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
  "claude-agent-environment",
  providerDriversOps.claudeAgentEnvironmentNative({
    ttlOneHour: true,
    compactWindow: "200k",
    baseEnv: { A: "1" },
    providerVars: { B: "2" },
    ownKey: "sk-own",
  }),
  {
    ENABLE_PROMPT_CACHING_1H: "1",
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: "200k",
    A: "1",
    B: "2",
    ANTHROPIC_API_KEY: "sk-own",
  },
);
push(
  results,
  "claude-agent-environment-plain",
  providerDriversOps.claudeAgentEnvironmentNative({
    ttlOneHour: false,
    compactWindow: null,
    baseEnv: { A: "1" },
    providerVars: {},
    ownKey: null,
  }),
  { A: "1" },
);
push(
  results,
  "opencode-retry-unreachable",
  openCodeRetryUpdateNative({
    sessionUpdate: "session_info_update",
    hasMeta: true,
    retryIsRecord: true,
    errorIsRecord: true,
    attempt: 3,
    typeFound: true,
    unreachable: true,
    message: "boom",
    outOfMemory: false,
    connection: "refused",
  }),
  { attempt: 2, cause: "unreachable", connection: "refused" },
);
push(
  results,
  "opencode-retry-oom",
  openCodeRetryUpdateNative({
    sessionUpdate: "session_info_update",
    hasMeta: true,
    retryIsRecord: true,
    errorIsRecord: true,
    attempt: 1,
    typeFound: true,
    unreachable: false,
    message: "out of memory",
    outOfMemory: true,
    connection: "unknown",
  }),
  { attempt: 1, cause: "outOfMemory" },
);
push(
  results,
  "opencode-retry-null",
  openCodeRetryUpdateNative({
    sessionUpdate: "other",
    hasMeta: true,
    retryIsRecord: true,
    errorIsRecord: true,
    attempt: 2,
    typeFound: true,
    unreachable: false,
    message: "",
    outOfMemory: false,
    connection: "unknown",
  }),
  null,
);
push(
  results,
  "attempt-retry",
  isOpenCodeAttemptRetryNative({
    sessionUpdate: "session_info_update",
    hasMeta: true,
    retryIsRecord: true,
    attemptIsNumber: true,
  }),
  true,
);
push(results, "sign-in-missing", providerRuntimeOps.signInMissingWorkspaceNative(true), true);
push(results, "sign-in-missing-no", providerRuntimeOps.signInMissingWorkspaceNative(false), false);
push(results, "only-requester", onlyRequesterNative(1, "person-1"), ["person-1"]);
push(results, "only-requester-two", onlyRequesterNative(2, "person-1"), []);
push(
  results,
  "local-question-secret",
  attentionRegistryOps.localQuestionNeedsOpenBotNative({ isSecret: true, idDiffers: false, optionsDiffer: false }),
  true,
);
push(
  results,
  "local-question-plain",
  attentionRegistryOps.localQuestionNeedsOpenBotNative({ isSecret: false, idDiffers: false, optionsDiffer: false }),
  false,
);
push(
  results,
  "marketplace-source",
  normalizeMarketplaceSourceNative({
    isRecord: true,
    listingId: "list-1",
    versionId: "v1",
    version: 3,
    skillIdsValid: true,
    routineIdsValid: true,
    skillIds: ["s1"],
    routineIds: [],
  }),
  { listingId: "list-1", versionId: "v1", version: 3, skillIds: ["s1"], routineIds: [] },
);
push(
  results,
  "marketplace-source-bad",
  normalizeMarketplaceSourceNative({
    isRecord: false,
    listingId: null,
    versionId: null,
    version: null,
    skillIdsValid: false,
    routineIdsValid: false,
    skillIds: [],
    routineIds: [],
  }),
  "error:The stored marketplace source is invalid.",
);
push(
  results,
  "user-config-media",
  opencodeConfigOps.openCodeUserConfigHasMediaSetupNative([
    { present: false, hasMedia: false },
    { present: true, hasMedia: true },
  ]),
  true,
);
push(
  results,
  "user-config-media-none",
  opencodeConfigOps.openCodeUserConfigHasMediaSetupNative([{ present: true, hasMedia: false }]),
  false,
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
  throw new Error(`${report.failed} misc sweep twentyfive case(s) differ. See ${join(outDir, "report.json")}`);
}
