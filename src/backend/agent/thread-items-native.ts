// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {
  CodexFlags,
  MessageClassifiers,
  ToolBasicsNative,
  ToolNamesNative,
  ToolTraceDetailShape,
  ToolUsageShape,
} from "./thread-items-native-types";
export type {
  CodexFlags,
  MessageClassifiers,
  RefusalFields,
  ToolBasicsNative,
  ToolNamesNative,
  ToolTraceDetailShape,
  ToolUsageKindNative,
  ToolUsageNative,
  ToolUsageShape,
} from "./thread-items-native-types";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { DEFAULT_PROVIDER_ACCOUNT_ID } from "@openbot/contracts/ipc";
import { AppServerError } from "../codex-app-server-error";
import { createNativeRequest, type NativeRecord } from "../native-request";
import { getString, type ThreadItem } from "../protocol";

export const requestNative = createNativeRequest("openbot_thread_items", "utf8_fixed");
const callNative = createNativeRequest("openbot_thread_items", "ascii_fixed");
export const {
  codexUnconfiguredNative,
  antigravityMatchNative,
  isClaudeContextOverflowNative,
  isPiContextOverflowNative,
  mayNotFitWindowNative,
  openCodeCompactionFailureNative,
  acpBridgedToolFromItemNative,
  acpBridgedToolNative,
  bridgedToolLookupNative,
  messageRecipientsNative,
  isShellCommandNative,
  boundedResultTextNative,
  toolCallNameNative,
} = callNative.operations("agent/thread-items");
const {
  resultPartsJson,
  refusedSessionNative,
  browserProgressTextNative,
  isDynamicToolCallNative,
  reportedErrorNative,
  toThreadItemNative,
  toolEvidenceNative,
  toolItemShapeNative,
} = requestNative.operations("agent/thread-items/utf8");
export {
  browserProgressTextNative,
  isDynamicToolCallNative,
  refusedSessionNative,
  reportedErrorNative,
  toolEvidenceNative,
  toolItemShapeNative,
  toThreadItemNative,
};

export function codexErrorFlagsNative(error: unknown): CodexFlags | undefined {
  if (!(error instanceof AppServerError)) {
    return requestNative.decode("codexFlagsNative", {
      op: "codexFlags",
      isAppServer: false,
      code: null,
      message: "",
      dataType: null,
      provider: null,
      errorInfo: null,
    });
  }
  return requestNative.decode("codexFlagsNative", {
    op: "codexFlags",
    isAppServer: true,
    code: typeof error.code === "number" && Number.isFinite(error.code) ? error.code : null,
    message: error.message,
    dataType: getString(error.data, "type"),
    provider: null,
    errorInfo: null,
  });
}

export function toolBasicsNative(item: ThreadItem, accountId: string | null): ToolBasicsNative | undefined {
  const exitCode = item.exitCode;
  if (typeof exitCode === "number" && !Number.isFinite(exitCode)) return undefined;
  return requestNative.decode("toolBasicsNative", {
    op: "toolBasics",
    type: item.type,
    status: getString(item, "status"),
    exitCode: typeof exitCode === "number" ? exitCode : null,
    accountId,
    defaultAccountId: DEFAULT_PROVIDER_ACCOUNT_ID,
  });
}

export function toolNamesNative(shape: ToolUsageShape): ToolNamesNative | undefined {
  return requestNative.decode("toolNamesNative", { op: "toolNames", ...shape });
}

export function toolTraceDetailNative(
  shape: ToolTraceDetailShape,
): { readonly command: string | null; readonly recipientAgentIds: string[] | null } | undefined {
  const result = requestNative.decode("toolTraceDetailNative", {
    op: "traceDetail",
    command: shape.command,
    sendMessage: shape.sendMessage,
    parseFailed: shape.parseFailed,
    recipients: Array.isArray(shape.recipients) ? shape.recipients : null,
    idLimit: INPUT_LIMITS.identifier,
    recipientLimit: INPUT_LIMITS.messageRecipients,
  });
  return result && { command: result.command, recipientAgentIds: result.recipients };
}

export function messageClassifiersNative(provider: string, message: string): MessageClassifiers | undefined {
  return requestNative.decode("messageClassifiersNative", { op: "messageClassifiers", provider, message });
}

export function resultPartsNative(value: unknown, keys: readonly string[]): string[] | undefined {
  return resultPartsJson.document<string[]>("array", value, keys);
}

export function toolActivityNative(
  fields: NativeRecord<"ToolActivityInput">,
): "browsing" | "delegating" | "editing" | "reading" | "reviewing" | "running" | "searching" | "working" | null | undefined {
  const activity = callNative.decode("toolActivityNative", { op: "toolActivity", ...fields });
  return activity === "null" ? null : activity;
}
