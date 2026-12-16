import type { ProfileIssueNative, RestrictionInputNative } from "./profile-tools-native-types";

export type { ProfileIssueNative, RestrictionInputNative } from "./profile-tools-native-types";

import { resolve } from "node:path";
import { nativeLibrary } from "../native-request";

export const callNative = nativeLibrary("agent/profile-tools", () => resolve(__dirname, "../../native/target/release"));

export function widensSettingsNative(
  access: string | null | undefined,
  computerUse: boolean | null | undefined,
  enforced: boolean,
  computerEnabled: boolean,
): boolean | undefined {
  return callNative.select(
    "boolean",
    { op: "widensSettings", access, computerUse, enforced, computerEnabled },
    "widens",
  );
}

export function restrictionInputNative(
  access: string | null | undefined,
  computerUse: boolean | null | undefined,
): RestrictionInputNative | undefined {
  const result = callNative.decode("restrictionInputNative", { op: "restrictionInput", access, computerUse });
  if (!result) return undefined;
  return {
    ...(result.access === null ? {} : { access: result.access }),
    ...(result.computerUse === null ? {} : { computerUse: result.computerUse }),
  };
}

export function profileErrorMessageNative(issues: readonly ProfileIssueNative[]): string | undefined {
  return callNative.select("text", { op: "errorMessageFromIssues", issues }, "text");
}

export function channelUnsupportedTextNative(
  tool: string,
  path: readonly PropertyKey[],
  createFields: readonly string[],
  updateFields: readonly string[],
  iconFields: readonly string[],
): string | undefined {
  return callNative.select(
    "text",
    { op: "channelUnsupportedText", tool, path, createFields, updateFields, iconFields },
    "text",
  );
}
