import type { DiscoveryDecision, DiscoveryEntryFields } from "./tool-discovery-native-types";

export type { DiscoveryDecision, DiscoveryEntryFields } from "./tool-discovery-native-types";

import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { type NativeRecord, nativeRequestModes } from "../native-request";

const request = nativeRequestModes("openbot_tool_discovery");
export const callAscii = request("ascii_retry");
const callNative = request("utf8_retry");

export const {
  repairJsonTextNative,
  trailingClosersNative,
  mcpCatalogToolsNative,
  toolDefinitionsNative,
  searchTermsFromParamsNative,
} = callNative.operations("agent/tool-discovery");

export const {
  isDiscoveryToolNative,
  wordsNative,
  claudeBridgedToolNameNative,
  catalogNamesNative,
  givesBrowserSchemasNative,
  pathWordNative,
  decodeArgumentsTextNative,
  browserToolsPrimerNative,
  unknownToolNamesTextNative,
  searchTermsNative,
  refusedCallTextNative,
  resolveDeferredNative,
  deferredNullValueNative,
  deferredCallNative,
  deferredCallArgumentsNative,
  withoutRepeatedEnvelopeNative,
} = callAscii.operations("agent/tool-discovery/ascii");

export function bridgedNameNative(input: unknown): string | null | undefined {
  if (!isDynamicRecord(input)) return null;
  const hasName = "name" in input;
  if (!hasName && !("tool" in input)) return null;
  return callNative.select("nullableText", { op: "bridgedNameFromInput", input, hasName }, "value");
}

export function callsDiscoveryToolNative(envelope: unknown): boolean | undefined {
  const input = isDynamicRecord(envelope) ? envelope : null;
  return callNative.select(
    "boolean",
    {
      op: "callsDiscoveryToolFromInput",
      input,
      hasName: input !== null && "name" in input,
    },
    "result",
  );
}

export function discoverToolsNative(
  entries: ReadonlyArray<DiscoveryEntryFields>,
  queries: readonly string[],
  terms: ReadonlySet<string>,
  limit: number | undefined,
  openbotNamespace: string,
  browserNamespace: string,
  browserScriptName: string,
): DiscoveryDecision | null {
  return (
    callNative.decode("discoverToolsNative", {
      op: "discover",
      entries,
      queries,
      terms: [...terms],
      limit,
      openbotNamespace,
      browserNamespace,
      browserScriptName,
    }) ?? null
  );
}

export function compactPlanNative(
  input: NativeRecord<"CompactPlanInput">,
): Array<Array<number> | undefined> | undefined {
  const plan = callNative.decode("compactPlanNative", { op: "compactPlan", ...input });
  return plan?.map((row) => row?.map((index) => index ?? -1));
}

export function catalogToolsPlanNative(
  fields: NativeRecord<"CatalogToolsPlanInput">,
): { readonly listed: number[][]; readonly added: number[][] } | undefined {
  const result = callNative.decode("catalogToolsPlanNative", { op: "catalogToolsPlan", ...fields });
  return result && { listed: result.listed.map((row) => row ?? []), added: result.added.map((row) => row ?? []) };
}

export function channelToolsPlanNative(
  fields: NativeRecord<"ChannelToolsPlanInput">,
): Array<number[] | undefined> | undefined {
  const plan = callNative.decode("channelToolsPlanNative", { op: "channelToolsPlan", ...fields });
  return plan?.map((row) => row ?? undefined);
}

export function callArgumentsNative(sent: unknown): DynamicRecord | null | undefined {
  return callAscii.select("nullableRecord", { op: "callArgumentsFromInput", sent: sent ?? null }, "arguments");
}

export function namesInSearchNative(
  params: { readonly tool: string; readonly arguments: unknown },
  names: readonly string[],
): string[] | undefined {
  return callNative.select("strings", { op: "namesInSearchFromParams", params, names }, "names");
}
