import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { readStoredAgentNative } from "../src/backend/agent-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "read-stored-agent-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
function baseFields(value: DynamicRecord) {
  return {
    value,
    validId: true,
    providerOk: true,
    modelOk: true,
    accessOk: true,
    additionalFoldersOk: true,
    additionalFoldersValue: undefined,
    excludedFoldersOk: true,
    excludedFoldersValue: undefined,
    computerUseOk: true,
    allowAutomationOk: true,
    allowNewChatOk: true,
    quickAcknowledgementOk: true,
    memoryOk: true,
    ownBrowserSessionOk: true,
    browserProfileIdOk: true,
    fastModeOk: true,
    ultrafastOk: true,
    busyMessageModeOk: true,
    taskLimitOk: true,
    providerAccountIdOk: true,
    backupModelsOk: true,
    usageLimitReturnOk: true,
    pendingRuntimeOk: true,
    pinnedAccountIdOk: true,
    hiddenAtOk: true,
    avatarHueOk: true,
    avatarColorOk: true,
    chatColorOk: true,
    liveVoiceOk: true,
    spokenVoiceOk: true,
    marketplacePresent: false,
    marketplaceOk: false,
    marketplaceValue: undefined,
    sessionSettingResetsOk: true,
    sessionSettingOverridesOk: true,
    nameOk: true,
    titleOk: true,
    descriptionOk: true,
    notificationsOk: true,
    reasoningOk: true,
    previewOk: true,
    updatedAtOk: true,
    avatarSeedOk: true,
    defaultModel: "gpt-6-luna",
    defaultAccess: "full",
    defaultReasoningEffort: "low",
    newAgentPreview: "No messages yet",
    titleFallback: "Agent 1",
    nowIso: "2026-01-01T00:00:00.000Z",
  };
}
function agentOf(value: unknown): DynamicRecord | undefined {
  return isDynamicRecord(value) && isDynamicRecord(value.agent) ? value.agent : undefined;
}
function repairedOf(value: unknown): string[] | undefined {
  if (!isDynamicRecord(value) || !Array.isArray(value.repaired)) return undefined;
  return value.repaired.filter((item): item is string => typeof item === "string");
}
const results: CaseResult[] = [];
function check(name: string, pass: boolean, native: unknown): void {
  results.push({ name, pass, nativeUsed: native !== undefined });
}
const completeRaw = parseNative(
  readStoredAgentNative(
    baseFields({
      id: "agent-1",
      workspacePath: "/tmp/ws",
      threadId: null,
      provider: "codex",
      model: "gpt-x",
      access: "full",
      name: "One",
      title: "Title",
      description: "Desc",
      notifications: true,
      reasoningEffort: "medium",
      preview: "Preview",
      updatedAt: null,
      avatarSeed: "agent-1",
      avatarHue: null,
      computerUse: false,
    }),
  ),
);
const completeAgent = agentOf(completeRaw);
const completeRepaired = repairedOf(completeRaw);
check(
  "complete",
  completeAgent?.name === "One" &&
    completeAgent?.model === "gpt-x" &&
    completeAgent?.avatarHue === null &&
    completeAgent?.computerUse === false &&
    completeRepaired?.length === 0,
  completeRaw,
);
const repairedRaw = parseNative(
  readStoredAgentNative({
    ...baseFields({
      id: "agent-1",
      workspacePath: "/tmp/ws",
      threadId: "t1",
      provider: "nope",
      model: 42,
      name: 42,
      title: "Title",
      description: "Desc",
      notifications: true,
      reasoningEffort: "medium",
      preview: "Preview",
      updatedAt: null,
      avatarSeed: "agent-1",
    }),
    providerOk: false,
    modelOk: false,
    avatarHueOk: false,
    nameOk: false,
  }),
);
const repairedAgent = agentOf(repairedRaw);
const repairedList = repairedOf(repairedRaw);
check(
  "repairs",
  repairedAgent?.model === "gpt-6-luna" &&
    repairedAgent?.name === "Agent 1" &&
    repairedAgent?.avatarHue === null &&
    !("provider" in (repairedAgent ?? {})) &&
    Array.isArray(repairedList) &&
    repairedList[0] === "provider" &&
    repairedList[1] === "model" &&
    repairedList.includes("name"),
  repairedRaw,
);
const badIdRaw = parseNative(
  readStoredAgentNative({
    ...baseFields({ id: "bad", workspacePath: "/tmp/ws", threadId: null }),
    validId: false,
  }),
);
check("unreadable-id", isDynamicRecord(badIdRaw) && badIdRaw.unreadable === "id" && badIdRaw.id === null, badIdRaw);
const badWorkspaceRaw = parseNative(
  readStoredAgentNative(baseFields({ id: "agent-1", workspacePath: 42, threadId: null })),
);
check(
  "unreadable-workspace",
  isDynamicRecord(badWorkspaceRaw) &&
    badWorkspaceRaw.unreadable === "workspacePath" &&
    badWorkspaceRaw.id === "agent-1",
  badWorkspaceRaw,
);
const badThreadRaw = parseNative(
  readStoredAgentNative(baseFields({ id: "agent-1", workspacePath: "/tmp/ws", threadId: 42 })),
);
check("unreadable-thread", isDynamicRecord(badThreadRaw) && badThreadRaw.unreadable === "threadId", badThreadRaw);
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
  throw new Error(`${report.failed} read stored agent case(s) differ. See ${join(outDir, "report.json")}`);
}
