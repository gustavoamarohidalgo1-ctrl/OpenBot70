import { nativeDocument, nativeStringFilter, requireNative } from "../native-request";
import { type TurnSlotHeadSummary, turnSlotsMayStartNative } from "./turn-slots-native";
import type { RoundReads, TurnSlotsOptions } from "./turn-slots-types";

export type { TurnSlotsOptions } from "./turn-slots-types";

const decide = nativeStringFilter("openbot_native_turn_slots_v1");

export class TurnSlots {
  readonly #options: TurnSlotsOptions;
  #round: RoundReads | null | undefined;

  constructor(options: TurnSlotsOptions) {
    this.#options = options;
  }

  round<T>(run: () => T): T {
    if (this.#round !== undefined) return run();
    this.#round = null;
    try {
      return run();
    } finally {
      this.#round = undefined;
    }
  }

  #readLanes(): RoundReads {
    const lanes = this.#options.lanes();
    const idle = lanes.filter((lane) => !this.#options.isRunning(lane));
    return { idle, running: lanes.length - idle.length, heads: new Map() };
  }

  #head(reads: RoundReads, lane: string): TurnSlotHeadSummary | null {
    const saved = reads.heads.get(lane);
    if (saved !== undefined) return saved;
    const next = this.#options.head(lane);
    const head = next ? { person: next.sender.kind === "user", createdAt: next.createdAt } : null;
    reads.heads.set(lane, head);
    return head;
  }

  mayStart(lane: string): boolean {
    const limit = this.#options.limit();
    if (limit === null) return true;
    const reads = this.#round ?? this.#readLanes();
    if (this.#round === null) this.#round = reads;
    const free = limit - reads.running;
    if (free <= 0) return false;
    const head = this.#head(reads, lane);
    if (!head) return true;
    reads.waiting ??= reads.idle.flatMap((key) => {
      if ((!this.#round && key === lane) || !this.#options.isWaiting(key)) return [];
      const other = this.#head(reads, key);
      return other ? [{ lane: key, head: other }] : [];
    });
    const waiting = reads.waiting;
    if (this.#round) {
      if (!reads.minimum) {
        const plan = decide(JSON.stringify({ op: "minimumSlots", running: reads.running, waiting }));
        const minimum = nativeDocument<number[]>("array", plan);
        if (minimum?.length === waiting.length) {
          const byLane = new Map<string, number>();
          for (const [index, required] of minimum.entries()) {
            const entry = waiting[index];
            if (entry && Number.isSafeInteger(required)) byLane.set(entry.lane, required);
          }
          reads.minimum = byLane;
        }
      }
      const required = reads.minimum?.get(lane);
      if (required !== undefined) return limit >= required;
    }
    const others = this.#round ? waiting.filter((other) => other.lane !== lane) : waiting;
    const result = decide(JSON.stringify({ op: "mayStart", free, lane, head, others }));
    const decision = nativeDocument<{ mayStart: boolean }>("object", result);
    if (typeof decision?.mayStart === "boolean") return decision.mayStart;
    return requireNative(turnSlotsMayStartNative(free, lane, head, others));
  }
}
