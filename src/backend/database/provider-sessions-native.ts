import type { ProviderSessionsNativeSource, SessionOperation } from "./provider-sessions-native-types";

export type { ProviderSessionsNativeSource } from "./provider-sessions-native-types";

import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { Effect } from "effect";
import { decodeProcessReply, readProcessReply } from "../native-process-reply";
import type * as n0 from "./hosted-site-event-log";
import type { PreparedBindProviderSession, ProviderSession } from "./provider-sessions";
import type { PreparedSaveThreadSummary, StoredThreadSummary } from "./thread-summaries";

const DEADLINE_MS = 15_000;
const OUTPUT_LIMIT_BYTES = 16 * 1024 * 1024;

function runProviderSessions<A>(
  source: ProviderSessionsNativeSource,
  operation: SessionOperation,
  fields: DynamicRecord,
  parse: (value: unknown) => A,
): Effect.Effect<A, Error> {
  const input = `${JSON.stringify({ databasePath: source.databasePath, operation, ...fields })}\n`;
  return readProcessReply(
    { binaryPath: source.nativePath, input, deadlineMs: DEADLINE_MS, outputLimitBytes: OUTPUT_LIMIT_BYTES },
    (stdout) => {
      const reply = decodeProcessReply("databaseReadResult", stdout);
      if (reply) {
        if (!reply.ok) throw new Error(reply.message);
        return parse(reply.result);
      }
      const envelope = JSON.parse(stdout);
      if (isDynamicRecord(envelope) && envelope.ok === true && Object.hasOwn(envelope, "result"))
        return parse(envelope.result);
      throw new Error("The provider sessions process wrote an invalid result.");
    },
  );
}

const ignoreResult = (): undefined => undefined;
const parseValue = <T>(value: unknown): T => JSON.parse(JSON.stringify(value));

export const bindPreparedProviderSessionInNativeProcess = (
  source: ProviderSessionsNativeSource,
  prepared: PreparedBindProviderSession,
): Effect.Effect<ProviderSession, Error> =>
  runProviderSessions(
    source,
    "bindProviderSession",
    { commandId: prepared.commandId, eventId: prepared.eventId, now: prepared.now, session: prepared.session },
    parseValue<ProviderSession>,
  );

export const deactivateProviderSessionsInNativeProcess = (
  source: ProviderSessionsNativeSource,
  threadId: string,
): Effect.Effect<unknown, Error> =>
  runProviderSessions(source, "deactivateProviderSessions", { threadId }, ignoreResult);

export const updateProviderSessionConfigInNativeProcess = (
  source: ProviderSessionsNativeSource,
  sessionId: string,
  threadId: string,
  model: string,
  effort: string,
  commandId: string,
): Effect.Effect<void, Error> =>
  runProviderSessions(
    source,
    "updateProviderSessionConfig",
    { commandId, sessionId, threadId, model, effort },
    ignoreResult,
  );

export const savePreparedThreadSummaryInNativeProcess = (
  source: ProviderSessionsNativeSource,
  prepared: PreparedSaveThreadSummary,
): Effect.Effect<StoredThreadSummary, Error> =>
  runProviderSessions(
    source,
    "saveThreadSummary",
    { commandId: prepared.commandId, eventId: prepared.eventId, summary: prepared.summary },
    parseValue<StoredThreadSummary>,
  );

export const recordPendingHostedSiteTerminalEventInNativeProcess = (
  source: ProviderSessionsNativeSource,
  event: n0.PendingHostedSiteTerminalEvent,
): Effect.Effect<void, Error> =>
  runProviderSessions(source, "recordHostedSiteEvent", { hostedKind: "pending", event }, ignoreResult);

export const recordActiveHostedSiteConversationEventInNativeProcess = (
  source: ProviderSessionsNativeSource,
  event: n0.ActiveHostedSiteConversationEvent,
): Effect.Effect<void, Error> =>
  runProviderSessions(source, "recordHostedSiteEvent", { hostedKind: "active", event }, ignoreResult);

export const deletePendingHostedSiteTerminalEventInNativeProcess = (
  source: ProviderSessionsNativeSource,
  agentId: string,
  operationId: string,
  status: n0.PendingHostedSiteTerminalEvent["status"],
): Effect.Effect<void, Error> =>
  runProviderSessions(
    source,
    "deleteEventsAndReceipt",
    { commandKind: "pendingHostedSiteTerminal", agentId, operationId, status },
    ignoreResult,
  );

export const deleteActiveHostedSiteConversationEventInNativeProcess = (
  source: ProviderSessionsNativeSource,
  agentId: string,
  operationId: string,
): Effect.Effect<void, Error> =>
  runProviderSessions(
    source,
    "deleteEventsAndReceipt",
    { commandKind: "activeHostedSiteConversation", agentId, operationId },
    ignoreResult,
  );
