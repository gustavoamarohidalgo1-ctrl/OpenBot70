import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { type CauseCode, isCauseCode } from "@openbot/telemetry";
import type { AcpTextKind, AcpThread, AcpTurn, RepeatedStepStop, ShownTail } from "./acp-client-types";
import { createNativeRequest, type NativeRecord, nativeAdapter, requireNative } from "./native-request";
import type { ThreadItem } from "./protocol";

export const callNative = nativeAdapter("acp-helpers");
export const operations = callNative.exports;
const stringValue = (request: unknown): string | undefined => callNative.select("text", request);
export const claimApprovedEditNative = (
  edits: readonly { readonly id: string; readonly paths: readonly string[] }[],
  paths: readonly string[],
) => callNative.api.claimEdit(edits, paths);
export const callsNoUpdateToolNative = (
  namespaces: readonly { readonly name: string; readonly tools: readonly string[] }[],
  title: string | null,
) => callNative.api.callsNoUpdate(namespaces, title);
export function withLoadedMessageIdsNative(
  items: readonly NativeRecord<"WithLoadedMessageIdsInputItem">[],
): (string | null)[] | undefined {
  const values = callNative.select("array", { op: "loadedMessageIds", items });
  if (values === undefined) return undefined;
  return values.every((entry): entry is string | null => entry === null || isString(entry)) ? values : undefined;
}
export function afterShownTailNative(fields: NativeRecord<"AfterShownTailInput">): number | undefined {
  return callNative.select("finite", { op: "afterShownTail", ...fields });
}
export function acpRequestCauseNative(code: number, cause: string): CauseCode | undefined {
  const text = stringValue({ op: "acpRequestCause", code, cause });
  return text !== undefined && isCauseCode(text) ? text : undefined;
}

const replay = createNativeRequest("openbot_acp_helpers", "utf8_64m");
type ToolKey = (id: string) => string;

function replayRow(update: SessionUpdate, toolKey?: ToolKey) {
  const kind = update.sessionUpdate;
  if (kind === "tool_call" || kind === "tool_call_update")
    return { kind, tool: update.toolCallId, key: toolKey?.(update.toolCallId) };
  if (kind === "agent_message_chunk" || kind === "agent_thought_chunk")
    return { kind, message: update.messageId, text: update.content.type === "text" ? update.content.text : null };
  return { kind };
}

const replayRows = (updates: readonly SessionUpdate[], toolKey?: ToolKey) =>
  updates.map((update) => replayRow(update, toolKey));

export function liveUpdate(
  thread: Pick<AcpThread, "shownIds" | "shownTail">,
  update: SessionUpdate,
  toolKey: ToolKey | undefined,
  flags: { state: boolean; retry: boolean; pending: boolean; failure: boolean },
) {
  const plan = requireNative(
    replay({
      op: "liveUpdate",
      ...flags,
      row: replayRow(update, toolKey),
      tail: toolKey ? thread.shownTail : null,
    }),
  );
  if (isString(plan.id)) {
    if (!thread.shownIds.has(plan.id)) thread.shownTail = { text: "", thought: "" };
    thread.shownIds.add(plan.id);
  } else if (isDynamicRecord(plan.tail) && isString(plan.tail.text) && isString(plan.tail.thought)) {
    thread.shownTail = { text: plan.tail.text, thought: plan.tail.thought };
  }
  return plan.action;
}

export const afterShownTail = (updates: readonly SessionUpdate[], start: number, tail: ShownTail): number =>
  start + requireNative(replay.select("number", { op: "remainingTailUpdates", updates: updates.slice(start), tail }));

export const replayedText = (updates: readonly SessionUpdate[], messageId: string): string =>
  requireNative(replay.select("text", { op: "replayedAnswerUpdates", updates, messageId }));

type OpenReplay = Pick<AcpTurn, "textMessageId" | "text" | "textMessageStart"> & {
  leadingThought: Pick<AcpTurn["leadingThought"], "messageId" | "hidden">;
  toolItems: { readonly size: number };
};

type ReplayPlan =
  | { readonly action: "mark"; readonly ids: string[]; readonly reset: boolean }
  | {
      readonly action: "replay";
      readonly extra: { readonly messageId: string; readonly text: string } | null;
      readonly entries: readonly {
        readonly index: number;
        readonly generated: string | null;
        readonly required: string | null;
      }[];
    };

export function backgroundReplayNative(
  updates: readonly SessionUpdate[],
  thread: Pick<AcpThread, "shownIds" | "shownTail" | "backgroundSkipUntil">,
  open: OpenReplay | null,
  toolKey?: ToolKey,
) {
  const text = replay.select("text", {
    op: "backgroundReplayFinal",
    rows: replayRows(updates, toolKey),
    updates,
    tasks: Boolean(toolKey),
    seen: [...thread.shownIds],
    tail: thread.shownTail,
    skip: Date.now() < thread.backgroundSkipUntil,
    open: open && {
      heldId: open.leadingThought.messageId,
      hidden: open.leadingThought.hidden,
      textId: open.textMessageId,
      text: open.text.slice(open.textMessageStart),
      tools: open.toolItems.size > 0,
    },
  });
  if (text === undefined) return undefined;
  const plan: ReplayPlan | null = JSON.parse(text);
  if (plan === null) return null;
  if (plan.action === "mark") return { action: "mark", ids: plan.ids, reset: plan.reset } as const;
  const entries: { update: SessionUpdate; required: string | null }[] = [];
  if (plan.extra !== null) {
    entries.push({
      required: null,
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: plan.extra.messageId,
        content: { type: "text", text: plan.extra.text },
      },
    });
  }
  for (const entry of plan.entries) {
    const update = updates[entry.index];
    if (!update) return undefined;
    if (entry.generated === null) entries.push({ update, required: entry.required });
    else if (update.sessionUpdate === "agent_message_chunk" || update.sessionUpdate === "agent_thought_chunk")
      entries.push({ update: { ...update, messageId: entry.generated }, required: entry.required });
    else return undefined;
  }
  return { action: "replay", entries } as const;
}

type Repetition = Pick<AcpTurn, "unprompted" | "recentSteps" | "repeatedTexts">;

type StepOutcome =
  | { readonly action: "skip" }
  | { readonly action: "clear" }
  | {
      readonly action: "append";
      readonly discard: number;
      readonly clearText: boolean;
      readonly stop: RepeatedStepStop | null;
    };

export function observeStep(
  turn: Repetition,
  id: string,
  item: ThreadItem,
  content: unknown,
  failed: boolean,
): RepeatedStepStop | null {
  if (turn.unprompted) return null;
  const step = {
    id,
    failed,
    key: JSON.stringify([item.name, item.arguments ?? null]),
    output: JSON.stringify(item.error ?? item.result ?? content ?? null),
  };
  const text = requireNative(
    callNative.select("text", {
      op: "observeStepFinal",
      steps: turn.recentSteps,
      step,
      name: item.name,
      command: isDynamicRecord(item.arguments) ? item.arguments.command : null,
    }),
  );
  const outcome: StepOutcome = JSON.parse(text);
  if (outcome.action === "skip") return null;
  if (outcome.action === "clear") {
    turn.recentSteps = [];
    turn.repeatedTexts.clear();
    return null;
  }
  turn.recentSteps = [...turn.recentSteps.slice(outcome.discard), step];
  if (outcome.clearText) turn.repeatedTexts.clear();
  return outcome.stop;
}

export function observeText(turn: Repetition, kind: AcpTextKind, text: string): RepeatedStepStop | null {
  if (turn.unprompted) return null;
  const previous = turn.repeatedTexts.get(kind);
  const raw = requireNative(
    callNative.select("text", {
      op: "observeTextFinal",
      text,
      previousKey: previous?.key ?? null,
      previousCount: previous?.count ?? null,
    }),
  );
  const result: { readonly key: string; readonly count: number; readonly stop: boolean } = JSON.parse(raw);
  if (result.count > 0) turn.repeatedTexts.set(kind, { key: result.key, count: result.count });
  return result.stop ? "error.agent.repeatedStepStopped" : null;
}
