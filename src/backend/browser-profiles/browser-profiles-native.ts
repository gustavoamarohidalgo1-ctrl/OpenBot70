// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {
  AgentBrowserProfileViewResult,
  BrowserProfileRecordDecision,
  BrowserProxyRecordDecision,
} from "./browser-profiles-native-types";
export type {
  AgentBrowserProfileViewResult,
  BrowserProfileRecordDecision,
  BrowserProxyRecordDecision,
} from "./browser-profiles-native-types";
import { AVATAR_HUES, BROWSER_PROXY_SCHEMES } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeInlineAdapter } from "../native-request";

const callNative = nativeInlineAdapter("browser-profiles/browser-profiles", "openbot_native_browser_profiles_v1");
export const { nameMismatchGuardNative, profileLimitReachedNative, namedTargetPickNative } = callNative.api;
const PROFILE_FIELDS = ["profile_id", "name", "hue"];
const PROXY_FIELDS = [
  "proxy_id",
  "kind",
  "scheme",
  "host",
  "port",
  "username",
  "has_password",
  "member_id",
];
function rowFinite(row: DynamicRecord, fields: readonly string[]): boolean {
  return fields.every((field) => {
    const value = row[field];
    return typeof value !== "number" || Number.isFinite(value);
  });
}

export function browserProfileRecordNative(row: DynamicRecord): BrowserProfileRecordDecision | undefined {
  if (!rowFinite(row, PROFILE_FIELDS)) return undefined;
  return JSON.parse(JSON.stringify(callNative.api.profileRecord(row, AVATAR_HUES)));
}

export function browserProxyRecordNative(row: DynamicRecord): BrowserProxyRecordDecision | undefined {
  if (!rowFinite(row, PROXY_FIELDS)) return undefined;
  return callNative.api.proxyRecord(row, BROWSER_PROXY_SCHEMES);
}

export const agentBrowserProfileViewNative = (
  agent: { readonly ownBrowserSession?: boolean; readonly browserProfileId?: string },
  profiles: readonly { readonly id: string; readonly name: string }[],
): AgentBrowserProfileViewResult | undefined =>
  callNative.api.browserProfileView(agent.ownBrowserSession ?? null, agent.browserProfileId ?? null, profiles);

export const sameNameAccentNative = (leftDecomposed: string, rightDecomposed: string) =>
  callNative.select(
    "boolean",
    { op: "sameNameAccentText", left: leftDecomposed.normalize("NFD"), right: rightDecomposed.normalize("NFD") },
    "value",
  );
