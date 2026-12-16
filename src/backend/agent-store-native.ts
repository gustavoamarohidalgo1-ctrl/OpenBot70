export type { ValidatedTextNative } from "./agent-store-native-types";

import { isAvatarMimeType } from "@openbot/contracts/avatar-images";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { AgentSummary, AvatarImageInput } from "@openbot/contracts/ipc";
import { legacyAgentId } from "@openbot/contracts/validation";
import { nativeAdapter } from "./native-request";

const callNative = nativeAdapter("agent-store");

export const {
  titleFromIdNative,
  agentAvatarUrlNative,
  permissionRefusalCodeNative,
  duplicationCommandIdNative,
  rebasedFolderNative,
  stringListValidNative,
  unreadableProfileKindNative,
  storedAgentBaseNative,
  storedAgentNative,
  applyAvatarColorNative,
  migrateLegacyAgentNative,
  normalizeStoredAgentNative,
  readStoredAgentNative,
  normalizeMarketplaceSourceNative,
  resetFastModeNative,
  avatarHueChangedNative,
  createRecordFieldsNative,
  duplicationDecisionNative,
  restoreRosterDecisionNative,
  textNative,
} = callNative.api;

function duplicateAgentNameFallback(
  sourceName: string,
  existingNames: readonly string[],
  nameLimit: number,
  hostLimit: number,
): string | null {
  const trimmedSource = sourceName.trim();
  const lowered = trimmedSource.toLowerCase();
  let found = -1;
  for (let index = 0; index + 5 <= lowered.length; index += 1) {
    if (lowered.slice(index, index + 5) !== " copy") continue;
    const rest = lowered.slice(index + 5);
    const validRest =
      rest.length === 0 ||
      (rest.startsWith(" ") && rest.length > 1 && [...rest.slice(1)].every((ch) => ch >= "0" && ch <= "9"));
    if (validRest) found = index;
  }
  const rawBase = found >= 0 ? trimmedSource.slice(0, found) : trimmedSource;
  const trimmedBase = rawBase.trim();
  const base = trimmedBase.length === 0 ? trimmedSource : trimmedBase;
  const existing = existingNames.map((name) => name.toLowerCase());
  for (let index = 1; index <= hostLimit + 1; index += 1) {
    const suffix = index === 1 ? " copy" : ` copy ${index}`;
    const keep = Math.max(1, nameLimit - suffix.length);
    const candidate = `${base.slice(0, keep).trimEnd()}${suffix}`;
    if (!existing.includes(candidate.toLowerCase())) return candidate;
  }
  return null;
}

export function duplicateAgentNameNative(
  sourceName: string,
  existingNames: readonly string[],
): string | null | undefined {
  const result = callNative.api.duplicateName(
    sourceName,
    existingNames,
    INPUT_LIMITS.agentName,
    INPUT_LIMITS.hostAgents,
  );
  if (result === undefined) {
    return duplicateAgentNameFallback(sourceName, existingNames, INPUT_LIMITS.agentName, INPUT_LIMITS.hostAgents);
  }
  return result.kind === "failed" ? null : result.name;
}

export const duplicationSignatureNative = (agent: AgentSummary) =>
  callNative.select("text", { op: "signature", agent }, "signature");

export const validAgentIdNative = (id: string) =>
  callNative.select("boolean", { op: "validAgentId", id, windows: process.platform === "win32" }, "valid");

export const applicationWorkspaceNative = (workspacePath: string, agentId: string): boolean | undefined => {
  const native = callNative.api.applicationWorkspace(workspacePath, agentId, legacyAgentId(agentId));
  if (native !== undefined) return native;
  const parts = workspacePath.split(/[\\/]/);
  const name = parts.at(-1) ?? "";
  const folder = parts.length >= 2 ? parts[parts.length - 2] : "";
  if (folder === "Agents") return name === agentId;
  return folder === "Bots" && (name === agentId || name === legacyAgentId(agentId));
};

function percentDecode(text: string, plusAsSpace: boolean): string | null {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (let index = 0; index < text.length; ) {
    const char = text[index];
    if (char === "%") {
      const hex = text.slice(index + 1, index + 3);
      if (hex.length !== 2 || !/^[0-9a-fA-F]{2}$/.test(hex)) return null;
      bytes.push(Number.parseInt(hex, 16));
      index += 3;
    } else if (plusAsSpace && char === "+") {
      bytes.push(32);
      index += 1;
    } else {
      const codePoint = text.codePointAt(index) ?? 0;
      const piece = String.fromCodePoint(codePoint);
      for (const byte of encoder.encode(piece)) bytes.push(byte);
      index += piece.length;
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

function firstIndex(text: string, chars: string): number {
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character !== undefined && chars.includes(character)) return index;
  }
  return -1;
}

function parseAgentAvatarUrlFallback(
  value: string,
  expectedAgentId: string,
): { version: string; mimeType: AvatarImageInput["mimeType"] } | null | undefined {
  for (const ch of value) if ((ch.codePointAt(0) ?? 0) <= 0x20) return undefined;
  const authorityStart = value.indexOf("://");
  if (authorityStart >= 0) {
    const authorityRest = value.slice(authorityStart + 3);
    const slash = authorityRest.indexOf("/");
    const authority = slash < 0 ? authorityRest : authorityRest.slice(0, slash);
    if (authority.includes("@")) return undefined;
  }
  const separator = value.indexOf("://");
  if (separator < 0) return null;
  if (value.slice(0, separator).toLowerCase() !== "openbot-avatar") return null;
  const rest = value.slice(separator + 3);
  const hostEndIndex = firstIndex(rest, "/?#");
  const hostEnd = hostEndIndex < 0 ? rest.length : hostEndIndex;
  if (rest.slice(0, hostEnd).toLowerCase() !== "agent") return null;
  const afterHost = rest.slice(hostEnd);
  const pathEndIndex = firstIndex(afterHost, "?#");
  const pathEnd = pathEndIndex < 0 ? afterHost.length : pathEndIndex;
  const path = afterHost.slice(0, pathEnd);
  const firstSegment = path.split("/").find((segment) => segment.length > 0) ?? "";
  const agentId = percentDecode(firstSegment, false);
  if (agentId === null) return null;
  let query = "";
  if (pathEnd < afterHost.length && afterHost[pathEnd] === "?") {
    const queryStart = pathEnd + 1;
    const hash = afterHost.indexOf("#", queryStart);
    const queryEnd = hash < 0 ? afterHost.length : hash;
    query = afterHost.slice(queryStart, queryEnd);
  }
  let version = "";
  let mimeType = "";
  let seenVersion = false;
  let seenType = false;
  for (const pair of query.split("&")) {
    if (pair.length === 0) continue;
    const equals = pair.indexOf("=");
    const rawKey = equals < 0 ? pair : pair.slice(0, equals);
    const rawValue = equals < 0 ? "" : pair.slice(equals + 1);
    const key = percentDecode(rawKey, true);
    if (key === null) continue;
    const decoded = percentDecode(rawValue, true);
    if (decoded === null) continue;
    if (key === "v" && !seenVersion) {
      version = decoded;
      seenVersion = true;
    } else if (key === "type" && !seenType) {
      mimeType = decoded;
      seenType = true;
    }
  }
  if (agentId !== expectedAgentId) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(version)) return null;
  if (!isAvatarMimeType(mimeType)) return null;
  return { version, mimeType };
}

export function parseAgentAvatarUrlNative(
  value: string,
  expectedAgentId: string,
): { version: string; mimeType: AvatarImageInput["mimeType"] } | null | undefined {
  const text = callNative.select("text", { op: "parseAvatarUrlFor", value, expectedAgentId });
  if (text === undefined) return parseAgentAvatarUrlFallback(value, expectedAgentId);
  return JSON.parse(text);
}

export const marketplaceSourceNative = (valueIsPresent: boolean, value: unknown): boolean | undefined =>
  callNative.select("boolean", valueIsPresent ? { op: "marketplaceSource", value } : { op: "marketplaceSource" });

export const storedAgentBaseValueNative = (value: unknown, windows: boolean): boolean | undefined =>
  callNative.select("boolean", { op: "storedAgentBaseValue", value, windows });

export const storedAgentValueNative = (value: unknown, windows: boolean, hiddenAtOk: boolean): boolean | undefined =>
  callNative.select("boolean", { op: "storedAgentValue", value, windows, hiddenAtOk });

export const storedLegacyValueNative = (value: unknown, windows: boolean): boolean | undefined =>
  callNative.select("boolean", { op: "storedLegacyValue", value, windows });

export const readStoredAgentValueNative = (
  value: unknown,
  windows: boolean,
  hiddenAtOk: boolean,
  nowIso: string,
): string | undefined => callNative.select("text", { op: "readStoredAgentValue", value, windows, hiddenAtOk, nowIso });

export const normalizeStoredAgentValueNative = (value: unknown, windows: boolean): string | undefined =>
  callNative.select("text", { op: "normalizeStoredAgentValue", value, windows });

export const normalizeMarketplaceSourceValueNative = (value: unknown) =>
  callNative.select("textOrRecord", { op: "normalizeMarketplaceSourceValue", value });
