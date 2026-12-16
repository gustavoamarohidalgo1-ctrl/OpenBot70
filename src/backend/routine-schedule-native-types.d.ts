import type { RoutineSchedule } from "@openbot/contracts/ipc";
import type { NativeRecord } from "./native-protocol";
export type ZoneInfo = NativeRecord<"ZoneInfo">;
export interface ZoneRequestFields {
  readonly windowStartMs: number;
  readonly windowEndMs: number;
  readonly baseOffsetMs: number;
  readonly transitions: ZoneInfo["transitions"];
}
export interface NativeRequest extends ZoneRequestFields {
  readonly op: "next" | "nextValid" | "onceInstant" | "collapse" | "missed" | "upcomingOccurrences";
  readonly limit?: number;
  readonly windowMs?: number;
  readonly schedule: RoutineSchedule;
  readonly afterMs?: number;
  readonly fromMs?: number;
  readonly nowMs?: number;
}
