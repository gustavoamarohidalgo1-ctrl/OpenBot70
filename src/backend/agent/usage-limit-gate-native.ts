import { resolve } from "node:path";
import { nativeLibrary } from "../native-request";

const callNative = nativeLibrary("agent/usage-limit-gate", () => resolve(__dirname, "../../native/target/release"));

export interface RefusedHoldNativeDecision {
  readonly count: number;
  readonly endsAt: number;
  readonly hold: number;
}

export interface FailureWindowNativeDecision {
  readonly infinite: boolean;
  readonly endsAt: number | null;
}

export interface FailureWindowNativeInput {
  readonly nowMs: number;
  readonly previousEndsAt: number | null;
  readonly previousInfinite: boolean;
  readonly resetDelayMs: number | null;
  readonly refusedHoldMs: number | null;
  readonly notOffered: boolean;
  readonly unlicensed: boolean;
}

export interface BackupWaitBackupNative {
  readonly found: boolean;
  readonly reachedPresent: boolean;
  readonly reachedResetsAt: number | null;
  readonly failureInfinite: boolean;
  readonly failureEndsAt: number | null;
  readonly refusalEndsAt: number | null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function spentWindowResetNative(input: {
  readonly windows: readonly unknown[];
  readonly nowSeconds: number;
}): number | null | undefined {
  return callNative.select("nullableNumber", {
    op: "spentWindowReset",
    windows: input.windows,
    nowSeconds: input.nowSeconds,
  });
}

export function limitKeyNative(provider: string, accountId: string | null, model: string): string | undefined {
  return callNative.select("text", { op: "limitKey", provider, accountId, model });
}

export function futureResetNative(value: number | null, nowMs: number): number | null | undefined {
  return callNative.select("nullableNumber", { op: "futureReset", value, nowMs });
}

export function resetElapsedNative(resetsAt: number | null, nowMs: number): boolean | undefined {
  return callNative.select("boolean", { op: "resetElapsed", resetsAt, nowMs });
}

export function refusedHoldNative(
  nowMs: number,
  last: { readonly count: number; readonly endsAt: number } | null,
  held: boolean,
): RefusedHoldNativeDecision | undefined {
  const result = callNative.select("record", { op: "refusedHold", nowMs, last, held });
  if (!result) return undefined;
  const { count, endsAt, hold } = result;
  if (!isFiniteNumber(count) || !isFiniteNumber(endsAt) || !isFiniteNumber(hold)) return undefined;
  return { count, endsAt, hold };
}

export function failureWindowNative(input: FailureWindowNativeInput): FailureWindowNativeDecision | undefined {
  const result = callNative.select("record", { op: "failureWindow", ...input });
  if (!result) return undefined;
  const { infinite, endsAt } = result;
  if (typeof infinite !== "boolean") return undefined;
  if (endsAt !== null && !isFiniteNumber(endsAt)) return undefined;
  if (infinite && endsAt !== null) return undefined;
  if (!infinite && endsAt === null) return undefined;
  return { infinite, endsAt };
}

export function failureDelayNative(endsAt: number, nowMs: number): number | undefined {
  const infinite = endsAt === Number.POSITIVE_INFINITY;
  if (!infinite && !Number.isFinite(endsAt)) return undefined;
  return callNative.select("number", {
    op: "failureDelay",
    nowMs,
    infinite,
    endsAt: infinite ? null : endsAt,
  });
}

export function limitDelayNative(resetsAt: number | null, readBlind: boolean, nowMs: number): number | undefined {
  return callNative.select("number", { op: "limitDelay", nowMs, resetsAt, readBlind });
}

export function returnDelayNative(resetsAt: number, nowMs: number): number | undefined {
  return callNative.select("number", { op: "returnDelay", nowMs, resetsAt });
}

export function backupWaitEndNative(
  nowMs: number,
  backups: readonly BackupWaitBackupNative[],
): number | null | undefined {
  return callNative.select("nullableNumber", { op: "backupWaitEnd", nowMs, backups });
}
