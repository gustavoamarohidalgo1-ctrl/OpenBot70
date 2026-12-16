import type { QueueDelivery } from "@openbot/contracts/ipc";
import type { TurnSlotHeadSummary, TurnSlotOtherSummary } from "./turn-slots-native";

export interface TurnSlotsOptions {
  limit(): number | null;
  lanes(): readonly string[];
  isRunning(lane: string): boolean;
  isWaiting(lane: string): boolean;
  head(lane: string): QueueDelivery | null;
}

export interface RoundReads {
  idle: string[];
  running: number;
  heads: Map<string, TurnSlotHeadSummary | null>;
  waiting?: TurnSlotOtherSummary[];
  minimum?: Map<string, number>;
}
