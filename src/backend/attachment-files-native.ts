import { resolve } from "node:path";
import { ATTACHMENT_LIMITS, INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { isNumber, isString } from "@openbot/contracts/runtime-values";
import { nativeAdapter, nativeLibrary } from "./native-request";

export type { AttachmentMetadataKindNative, ManifestAttachmentNative } from "./attachment-files-native-types";

const callNative = nativeAdapter("attachment-files");
const direct = nativeLibrary("attachment-files", () => resolve(__dirname, "../native/target/release"));
const W = process.platform === "win32";

export const operations = callNative.exports;
export const isHeifImageNative = (header: Uint8Array) =>
  callNative.select("boolean", { op: "isHeifImage", header: [...header] });

export interface WithoutTurnCopiesPlanNative {
  readonly keep: number[];
  readonly shown: number[];
  readonly copies: string[];
}

export function callNativeOp<T>(op: string, input: object): T | undefined {
  return direct.select("record", {
    op,
    ...input,
    w: W,
    max: ATTACHMENT_LIMITS.fileBytes,
    maxTotal: ATTACHMENT_LIMITS.totalBytes,
    maxCount: INPUT_LIMITS.attachments,
    lim: [INPUT_LIMITS.path, INPUT_LIMITS.attachmentName, INPUT_LIMITS.mimeType],
  }) as unknown as T | undefined;
}

export function withoutTurnCopiesPlanNative(input: {
  readonly staged: readonly { readonly id: string; readonly digest: string | null }[];
  readonly shown: readonly { readonly digest: string }[];
}): WithoutTurnCopiesPlanNative | undefined {
  const result = direct.select("record", { op: "withoutTurnCopiesPlan", ...input });
  if (!result) return undefined;
  const { keep, shown, copies } = result;
  if (!Array.isArray(keep) || !keep.every(isNumber)) return undefined;
  if (!Array.isArray(shown) || !shown.every(isNumber)) return undefined;
  if (!Array.isArray(copies) || !copies.every(isString)) return undefined;
  return { keep, shown, copies };
}

export function openSourceFailureNative(input: {
  readonly allowAnyReadablePath: boolean;
  readonly reasons: readonly string[];
  readonly path: string;
}): string | undefined {
  return direct.select("text", { op: "openSourceFailure", ...input });
}

export function sharedReferencePathNative(value: string): boolean | undefined {
  return direct.select("boolean", { op: "sharedReferencePath", value });
}

export function answerFileAcceptedNative(input: {
  readonly metadataSuccess: boolean;
  readonly size: number | null;
  readonly path: string;
  readonly keptPaths: readonly string[];
}): boolean | undefined {
  return direct.select("boolean", { op: "answerFileAccepted", ...input });
}
