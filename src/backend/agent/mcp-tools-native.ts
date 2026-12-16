import type { McpToolCallPrepared, McpToolCallResponseNative } from "./mcp-tools-native-types";

export type { McpPreparedItem, McpToolCallPrepared, McpToolCallResponseNative } from "./mcp-tools-native-types";

import * as n0 from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { type NativeRecord, nativeAdapter } from "../native-request";

const callNative = nativeAdapter("agent/mcp-tools");
export const operations = callNative.exports;

export function findAgentMcpToolNative(
  configs: readonly n0.McpServerConfig[],
  name: string,
): { config: n0.McpServerConfig; tool: string } | null | undefined {
  const result = callNative({ op: "findToolFromConfigs", configs: [...configs], name });
  if (!result || typeof result.found !== "boolean") return undefined;
  if (!result.found) return null;
  if (typeof result.index !== "number" || !Number.isSafeInteger(result.index) || typeof result.tool !== "string") {
    return undefined;
  }
  const config = configs[result.index];
  return config === undefined ? undefined : { config, tool: result.tool };
}

export function agentFallbackMcpServersNative(
  enabled: readonly n0.McpServerConfig[],
  savedIds: ReadonlySet<string>,
  agent: { readonly access?: string | undefined; readonly computerUse?: boolean | undefined },
): n0.McpServerConfig[] | undefined {
  const result = callNative({
    op: "agentFallbackServers",
    enabled: [...enabled],
    savedIds: [...savedIds],
    agent,
    githubId: n0.GITHUB_CONNECTOR_MCP_SERVER_ID,
    computerUseId: n0.COMPUTER_USE_MCP_SERVER_ID,
    reservedNames: [...n0.RESERVED_MCP_SERVER_NAMES],
  });
  if (!result || !Array.isArray(result.indexes)) return undefined;
  const out: n0.McpServerConfig[] = [];
  for (const index of result.indexes) {
    if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) return undefined;
    const config = enabled[index];
    if (config === undefined) return undefined;
    out.push(config);
  }
  return out;
}

export const mcpFallbackRunsServerNative = (
  config: Pick<n0.McpServerConfig, "transport">,
  agent: { readonly access?: n0.AgentAccess | undefined },
) =>
  callNative.select(
    "boolean",
    { op: "fallbackRunsForAgent", transport: config.transport, access: agent.access ?? null },
    "runs",
  );

export function mcpToolCallResponseNative(prepared: McpToolCallPrepared): McpToolCallResponseNative | undefined {
  const result = callNative.decode("mcpToolCallResponseNative", { op: "toolCallResponse", ...prepared });
  return result && { success: result.success, contentItems: result.items };
}

export function signInNeededNative(
  fields: NativeRecord<"SignInNeededInput">,
): { next: string; lastSignInError?: string } | undefined {
  const result = callNative({ op: "signInNeeded", ...fields });
  const value = result?.value;
  if (!isDynamicRecord(value) || typeof value.next !== "string") return undefined;
  return typeof value.lastSignInError === "string"
    ? { next: value.next, lastSignInError: value.lastSignInError }
    : { next: value.next };
}
