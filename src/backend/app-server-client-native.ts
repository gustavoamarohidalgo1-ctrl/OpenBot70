import { randomUUID } from "node:crypto";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { type NativeRecord, nativeInlineAdapter, requireNative } from "./native-request";

const callNative = nativeInlineAdapter("app-server-client", "openbot_native_app_server_client_v1");
export const operations = callNative.exports;

export function freshCursorNative(
  fields: NativeRecord<"FreshCursorInput">,
): { readonly cursor: string } | { readonly repeat: true } | undefined {
  const result = callNative({ op: "freshCursor", ...fields, seen: [...fields.seen] });
  if (!result) return undefined;
  if (result.repeat === true) return { repeat: true };
  return isString(result.cursor) ? { cursor: result.cursor } : undefined;
}

function ids(value: unknown): string[] {
  if (Array.isArray(value) && value.every(isString)) return value;
  throw new Error("Native operation is unavailable.");
}

export interface StalledTurn {
  threadId: string;
  turnId: string;
  openItems: number;
  silentForMinutes: number;
}

const releaseTurns = new FinalizationRegistry<string>((owner) => {
  callNative({ op: "turnEvents", action: "clear", owner });
});

export class CodexTurnTracker {
  readonly #owner = randomUUID();

  constructor() {
    releaseTurns.register(this, this.#owner);
  }

  #send(action: string, fields: DynamicRecord) {
    return requireNative(callNative({ op: "turnEvents", owner: this.#owner, action, ...fields }));
  }

  steer(id: number, params: unknown) {
    if (!isDynamicRecord(params)) return;
    const result = this.#send("steer", { id, params });
    const threadId = result.threadId;
    const turnId = result.turnId;
    if (!isString(threadId) || !isString(turnId)) return;
    return (accepted: boolean) => {
      const { unread } = this.#send("settle", { id, accepted });
      return isString(unread) ? { threadId, turnId, unreadSteers: [unread] } : undefined;
    };
  }

  observe(
    method: string,
    threadId: string,
    params: DynamicRecord,
    key: string | null,
    interrupted: boolean,
    now: number,
  ) {
    const result = this.#send("notify", { method, threadId, params, key, interrupted, now });
    if (typeof result.running !== "boolean" || typeof result.stopTurn !== "boolean") {
      throw new Error("Native operation is unavailable.");
    }
    return { running: result.running, stopTurn: result.stopTurn, unread: ids(result.unread), stop: ids(result.stop) };
  }

  request(id: string, thread: string, key: string) {
    this.#send("request", { id, thread, key });
  }

  respond(id: string, now: number) {
    this.#send("respond", { id, now });
  }

  stop(thread: string) {
    return ids(this.#send("stop", { thread }).stop);
  }

  stalls(before: number, now: number, interrupted: ReadonlySet<string>): StalledTurn[] {
    const { stalled } = this.#send("stalls", { before, now, interrupted: [...interrupted] });
    if (
      !Array.isArray(stalled) ||
      !stalled.every(
        (row): row is StalledTurn =>
          isDynamicRecord(row) &&
          isString(row.threadId) &&
          isString(row.turnId) &&
          typeof row.openItems === "number" &&
          typeof row.silentForMinutes === "number",
      )
    )
      throw new Error("Native operation is unavailable.");
    return stalled;
  }

  clear() {
    this.#send("clear", {});
  }
}
