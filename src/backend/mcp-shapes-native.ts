import type { FilterConfigEntry, McpParamsResult } from "./mcp-shapes-native-types";

export type {
  AcpMcpServerNameInput,
  CodexMcpServerKeyInput,
  CodexMcpServerKeyTakenInput,
  FilterConfigEntry,
  FingerprintEntry,
} from "./mcp-shapes-native-types";

import type { McpServerConfig } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type * as n0 from "./mcp-provider-shapes";
import { type NativeRecord, nativeAdapter } from "./native-request";

export const callNativeObject = nativeAdapter("mcp-shapes");
export const {
  pickWindowsExecutableNative,
  grokMcpServerNameNative,
  providerMcpServerNameNative,
  expandHomePathNative,
  appendToolRuntimesNative,
  acpMcpServerNameNative,
  codexMcpServerKeyNative,
  codexMcpServerKeyTakenNative,
  codexDirectNamespacesNative,
  mcpFingerprintValuesNative,
  windowsPathEntriesNative,
  windowsCommandNamesNative,
  plainKeyPlaceholdersNative,
  userLayerIndexNative,
  mcpHandoffHeadersNative,
} = callNativeObject.api;

export const codexOwnTransportsNative: (
  configured: DynamicRecord | null,
  placeholderCommand: string,
  placeholderUrl: string,
) => n0.CodexOwnTransports | undefined = callNativeObject.api.codexOwnTransportsNative;

export const codexDisabledListNative: (
  configured: DynamicRecord | null,
) => Record<string, n0.CodexDisabledMcpServer> | undefined = callNativeObject.api.codexDisabledListNative;

export const isConfigEntry = (value: unknown): value is McpServerConfig => isDynamicRecord(value) && isString(value.id);

function mcpParamsNative(params: unknown): McpParamsResult | undefined {
  return callNativeObject.decode("mcpParamsNative", { op: "paramsFromInput", params: params ?? null });
}

export const computerUseParamNative = (params: unknown): boolean | undefined => mcpParamsNative(params)?.computerUse;

export function mcpAgentParamNative(params: unknown): string | null | undefined {
  const result = mcpParamsNative(params);
  return result ? result.agentId : undefined;
}

function environmentNative(config: McpServerConfig, pathOverride: string | null): Record<string, string> | undefined {
  return callNativeObject.decode("mcpEnvironmentNative", {
    op: "environmentForConfig",
    envPassthrough: config.envPassthrough,
    envValues: config.envPassthrough.map((name) => process.env[name] ?? null),
    env: config.env,
    pathOverride,
  });
}

export const mcpEnvironmentNative = (config: McpServerConfig): Record<string, string> | undefined =>
  environmentNative(config, null);

export const mcpLaunchEnvironmentNative = (
  config: McpServerConfig,
  path: string | null,
): Record<string, string> | undefined => environmentNative(config, path ? path : null);

const isServerRecord = <T>(value: unknown): value is Record<string, T> =>
  isDynamicRecord(value) && Object.values(value).every((entry) => isDynamicRecord(entry));

export function codexThreadMcpServersNative(
  disabledServers: Readonly<Record<string, n0.CodexDisabledMcpServer>>,
  servers: Readonly<Record<string, n0.CodexMcpServer>>,
): Record<string, n0.CodexMcpServer | n0.CodexDisabledMcpServer> | undefined {
  const result = callNativeObject({ op: "codexThreadServers", disabled: disabledServers, servers });
  return result && isServerRecord<n0.CodexMcpServer | n0.CodexDisabledMcpServer>(result.record)
    ? result.record
    : undefined;
}

const isDropEntry = (value: unknown): value is n0.McpServerDrop =>
  isDynamicRecord(value) && isString(value.name) && isString(value.reason) && isString(value.detail);

const isDropList = (value: unknown): value is n0.McpServerDrop[] =>
  Array.isArray(value) && value.every((entry) => isDropEntry(entry));

const isClaudeRecord = (value: unknown): value is Record<string, n0.ClaudeMcpServer> =>
  isDynamicRecord(value) &&
  Object.values(value).every((entry) => isDynamicRecord(entry) && (entry.type === "stdio" || entry.type === "http"));

export function claudeHandoffNative(
  servers: readonly n0.UsableMcpServer[],
  userAgent: string | null,
  env: NodeJS.ProcessEnv,
): { readonly servers: Record<string, n0.ClaudeMcpServer>; readonly dropped: n0.McpServerDrop[] } | undefined {
  const result = callNativeObject({ op: "claudeHandoff", servers, userAgent, env });
  if (!result || !isClaudeRecord(result.servers) || !isDropList(result.dropped)) return undefined;
  return { servers: result.servers, dropped: result.dropped };
}

const isAcpServerEntry = (value: unknown): value is n0.AcpMcpServer => isDynamicRecord(value) && isString(value.name);

export function acpHandoffNative(
  servers: readonly n0.UsableMcpServer[],
  computedNames: readonly string[],
  env: NodeJS.ProcessEnv,
  relaysStdio: boolean,
  limit: number | null,
  details: {
    readonly limitDetail: string;
    readonly nameConflictDetail: string;
    readonly workingDirectoryDetail: string;
  },
): { readonly servers: n0.AcpMcpServer[]; readonly dropped: n0.McpServerDrop[] } | undefined {
  const result = callNativeObject({
    op: "acpHandoff",
    servers,
    computedNames,
    env,
    relaysStdio,
    limit,
    limitDetail: details.limitDetail,
    nameConflictDetail: details.nameConflictDetail,
    workingDirectoryDetail: details.workingDirectoryDetail,
  });
  if (
    !result ||
    !Array.isArray(result.servers) ||
    !result.servers.every((entry) => isAcpServerEntry(entry)) ||
    !isDropList(result.dropped)
  ) {
    return undefined;
  }
  return { servers: result.servers, dropped: result.dropped };
}

export function filterConfigsNative(
  entries: readonly FilterConfigEntry[],
  mode: "deferred" | "opencode",
  computerUseId: string,
): readonly McpServerConfig[] | undefined {
  const result = callNativeObject({ op: "filterConfigs", entries, mode, computerUseId });
  return result && Array.isArray(result.configs) ? result.configs : undefined;
}

export function codexHandoffNative(
  servers: readonly n0.UsableMcpServer[],
  own: n0.CodexOwnTransports,
  env: NodeJS.ProcessEnv,
  nameConflictDetail: string,
): { readonly servers: Record<string, n0.CodexMcpServer>; readonly dropped: n0.McpServerDrop[] } | undefined {
  const result = callNativeObject({
    op: "codexHandoff",
    servers,
    own,
    env,
    nameConflictDetail,
  });
  if (!result || !isServerRecord<n0.CodexMcpServer>(result.servers) || !isDropList(result.dropped)) return undefined;
  return { servers: result.servers, dropped: result.dropped };
}

export function codexConfigEditsNative(
  saved: DynamicRecord | null,
  own: n0.CodexOwnTransports,
  servers: Readonly<Record<string, n0.CodexMcpServer>>,
  placeholderCommand: string,
  placeholderUrl: string,
  computerUseName: string,
):
  | {
      readonly edits: readonly {
        readonly keyPath: string;
        readonly value: DynamicRecord | null;
        readonly mergeStrategy: "replace";
      }[];
    }
  | undefined {
  const result = callNativeObject({
    op: "codexConfigEdits",
    saved,
    own,
    servers,
    placeholderCommand,
    placeholderUrl,
    computerUseName,
  });
  return result && Array.isArray(result.edits) ? { edits: result.edits } : undefined;
}

export function registrationValueNative(
  fields: NativeRecord<"RegistrationValueInput">,
): DynamicRecord | null | undefined {
  return callNativeObject.select("nullableRecord", { op: "registrationValueFromFields", ...fields }, "value");
}
