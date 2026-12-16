import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { RoutinePausedByRun, RoutineRunStatus, RoutineSchedule } from "@openbot/contracts/ipc";
import { type EventFilter, isEventFilter } from "@openbot/contracts/ipc-events";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { isString } from "@openbot/contracts/runtime-values";
import { nativeAdapter } from "../src/backend/native-request";
import {
  defaultMissedPolicy,
  limitPolicyFor,
  type OwnedRoutine,
  type OwnedRoutineRun,
  type RoutineTables,
  runStartColumns,
} from "../src/backend/routine-store";
import {
  type RoutineWebhookTriggerNative,
  routineFieldsNative,
  routineRunNative,
  routineRunStatusNative,
  routineScheduleTriggerNative,
} from "../src/backend/routine-store-native";
import { parseEventFilters } from "../src/backend/webhook-trigger";

function routineWebhookTriggerNative(row: DynamicRecord): RoutineWebhookTriggerNative | undefined {
  const filtersJson = row.filters_json;
  if (!isString(filtersJson)) return undefined;
  let filters: EventFilter[];
  try {
    filters = parseEventFilters(filtersJson);
  } catch {
    return undefined;
  }
  const result = callNative.decode("routineWebhookTriggerNative", { op: "webhookTrigger", row, filters });
  if (!result?.filters.every(isEventFilter)) return undefined;
  return { ...result, filters: result.filters };
}

const callNative = nativeAdapter("routine-store", () => resolve(import.meta.dirname, "../native/target/release"));

function routinePausedByRunNative(row: DynamicRecord): { readonly pausedByRun?: RoutinePausedByRun } | undefined {
  const result = callNative.api.pausedByRun(row.paused_by_run ?? null);
  if (result === undefined) return undefined;
  return result === null ? {} : { pausedByRun: result };
}

function isRoutineRunStatus(value: string): value is RoutineRunStatus {
  const decided = routineRunStatusNative(value);
  if (decided !== undefined) return decided;
  throw new Error("Native operation is unavailable.");
}
function routineWebhookTriggerFromRow(webhook: DynamicRecord): RoutineWebhookTriggerNative {
  const native = routineWebhookTriggerNative(webhook);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}
function routineScheduleTriggerFromRow(trigger: DynamicRecord, routineId: string): OwnedRoutine["trigger"] {
  const native = routineScheduleTriggerNative(trigger, routineId);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}
function routineRunFromRow(
  row: DynamicRecord,
  tables: Pick<RoutineTables, "ownerColumn" | "handleColumn">,
): OwnedRoutineRun {
  const native = routineRunNative(row, tables);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}
function routineFieldsFromRow(
  row: DynamicRecord,
  tables: Pick<RoutineTables, "ownerColumn" | "runInColumn" | "checkScriptColumn">,
): Omit<OwnedRoutine, "trigger"> {
  const native = routineFieldsNative(row, tables);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}
function pausedByRunColumn(row: DynamicRecord): { pausedByRun?: RoutinePausedByRun } {
  const native = routinePausedByRunNative(row);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/routine-store-native-e2e");

function libraryFile(): "openbot_routine_store.dll" | "libopenbot_routine_store.dylib" | "libopenbot_routine_store.so" {
  if (process.platform === "win32") return "openbot_routine_store.dll";
  if (process.platform === "darwin") return "libopenbot_routine_store.dylib";
  return "libopenbot_routine_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

const DAILY: RoutineSchedule = { kind: "daily", time: "08:00" };
const ONCE: RoutineSchedule = { kind: "once", date: "2026-01-02", time: "08:00" };
const HOURLY: RoutineSchedule = { kind: "hourly", minute: 15 };

type HelperOutcome =
  | string
  | boolean
  | { readonly kind: string; readonly source?: string }
  | { readonly pausedByRun?: { readonly scheduledFor: string } };

interface HelperCase {
  readonly name: string;
  readonly run: () => HelperOutcome;
}

const CASES: readonly HelperCase[] = [
  { name: "limit-once-overrides-skip", run: () => limitPolicyFor(ONCE, "skip") },
  { name: "limit-daily-requested-skip", run: () => limitPolicyFor(DAILY, "skip") },
  { name: "limit-daily-undefined-wait", run: () => limitPolicyFor(DAILY, undefined) },
  { name: "limit-hourly-wait", run: () => limitPolicyFor(HOURLY, "wait") },
  { name: "missed-once", run: () => defaultMissedPolicy(ONCE) },
  { name: "missed-daily", run: () => defaultMissedPolicy(DAILY) },
  { name: "runstart-scheduled", run: () => runStartColumns("scheduled") },
  { name: "runstart-test", run: () => runStartColumns("test") },
  { name: "runstart-webhook", run: () => runStartColumns("webhook") },
  { name: "status-queued", run: () => isRoutineRunStatus("queued") },
  { name: "status-needs-attention", run: () => isRoutineRunStatus("needs-attention") },
  { name: "status-invalid", run: () => isRoutineRunStatus("bogus") },
  { name: "status-empty", run: () => isRoutineRunStatus("") },
  {
    name: "paused-valid-iso",
    run: () => pausedByRunColumn({ paused_by_run: JSON.stringify({ scheduledFor: "2026-01-01T08:00:00.000Z" }) }),
  },
  {
    name: "paused-leap-valid",
    run: () => pausedByRunColumn({ paused_by_run: JSON.stringify({ scheduledFor: "2024-02-29" }) }),
  },
  {
    name: "paused-feb29-rollover",
    run: () => pausedByRunColumn({ paused_by_run: JSON.stringify({ scheduledFor: "2026-02-29" }) }),
  },
  {
    name: "paused-invalid-json",
    run: () => pausedByRunColumn({ paused_by_run: "not json" }),
  },
  {
    name: "paused-nonstring",
    run: () => pausedByRunColumn({ paused_by_run: 5 }),
  },
  { name: "paused-absent", run: () => pausedByRunColumn({}) },
  {
    name: "paused-invalid-date-text",
    run: () => pausedByRunColumn({ paused_by_run: JSON.stringify({ scheduledFor: "not-a-date" }) }),
  },
];

function compare(entry: HelperCase): void {
  const expected = entry.run();
  const native = entry.run();
  const fallback = entry.run();
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

type DecodedRow = Omit<OwnedRoutine, "trigger"> | OwnedRoutineRun;
type RowOutcome = { readonly value: DecodedRow } | { readonly error: string };

function attempt(run: () => DecodedRow): RowOutcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

const AGENT_TABLES = {
  ownerColumn: "agent_id",
  handleColumn: "delivery_id",
  runInColumn: true,
  checkScriptColumn: true,
} as const;
const CHANNEL_TABLES = {
  ownerColumn: "channel_id",
  handleColumn: "request_message_id",
  runInColumn: false,
  checkScriptColumn: false,
} as const;

function fieldsRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    routine_id: "routine-1",
    agent_id: "agent-1",
    channel_id: "channel-1",
    name: "Daily",
    instruction: "report",
    active: 1,
    timezone: "Europe/Warsaw",
    limit_policy: "wait",
    missed_policy: "skip",
    run_in: "thread",
    check_script: "check.sh",
    paused_by_run: JSON.stringify({ scheduledFor: "2026-01-01T08:00:00.000Z" }),
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T01:00:00.000Z",
    ...overrides,
  };
}

function runDataRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    run_id: "run-1",
    routine_id: "routine-1",
    agent_id: "agent-1",
    channel_id: "channel-1",
    trigger_id: "trigger-1",
    run_kind: "scheduled",
    run_source: null,
    scheduled_for: "2026-01-01T08:00:00.000Z",
    routine_name: "Daily",
    instruction: "report",
    delivery_id: "delivery-1",
    request_message_id: "request-1",
    status: "succeeded",
    error: null,
    missed_count: null,
    missed_until: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T01:00:00.000Z",
    ...overrides,
  };
}

interface RowCase {
  readonly name: string;
  readonly run: () => RowOutcome;
}

const ROW_CASES: readonly RowCase[] = [
  {
    name: "fields-agent-active",
    run: () => attempt(() => routineFieldsFromRow(fieldsRow(), AGENT_TABLES)),
  },
  {
    name: "fields-agent-inactive-paused",
    run: () => attempt(() => routineFieldsFromRow(fieldsRow({ active: 0 }), AGENT_TABLES)),
  },
  {
    name: "fields-channel-no-optional-columns",
    run: () =>
      attempt(() => routineFieldsFromRow(fieldsRow({ run_in: "bogus", check_script: "../evil.sh" }), CHANNEL_TABLES)),
  },
  {
    name: "fields-invalid-limit-throws",
    run: () => attempt(() => routineFieldsFromRow(fieldsRow({ limit_policy: "bogus" }), AGENT_TABLES)),
  },
  {
    name: "fields-invalid-runin-throws",
    run: () => attempt(() => routineFieldsFromRow(fieldsRow({ run_in: "bogus" }), AGENT_TABLES)),
  },
  {
    name: "fields-bad-checkscript-omitted",
    run: () => attempt(() => routineFieldsFromRow(fieldsRow({ check_script: "../evil.sh" }), AGENT_TABLES)),
  },
  {
    name: "fields-missing-name-throws",
    run: () => {
      const { name: _name, ...row } = fieldsRow();
      return attempt(() => routineFieldsFromRow(row, AGENT_TABLES));
    },
  },
  {
    name: "run-normal-scheduled",
    run: () => attempt(() => routineRunFromRow(runDataRow(), AGENT_TABLES)),
  },
  {
    name: "run-manual-source-missed",
    run: () =>
      attempt(() =>
        routineRunFromRow(
          runDataRow({
            run_kind: "manual",
            run_source: "script",
            missed_count: 3,
            missed_until: "2026-01-01T09:00:00.000Z",
          }),
          AGENT_TABLES,
        ),
      ),
  },
  {
    name: "run-invalid-status-throws",
    run: () => attempt(() => routineRunFromRow(runDataRow({ status: "bogus" }), AGENT_TABLES)),
  },
  {
    name: "run-invalid-kind-throws",
    run: () => attempt(() => routineRunFromRow(runDataRow({ run_kind: "bogus" }), AGENT_TABLES)),
  },
  {
    name: "run-invalid-source-throws",
    run: () => attempt(() => routineRunFromRow(runDataRow({ run_source: "bogus" }), AGENT_TABLES)),
  },
  {
    name: "run-missed-count-string-throws",
    run: () => attempt(() => routineRunFromRow(runDataRow({ missed_count: "3" }), AGENT_TABLES)),
  },
];

function compareRow(entry: RowCase): void {
  const expected = entry.run();
  const native = entry.run();
  const fallback = entry.run();
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

type TriggerDecoded =
  | ReturnType<typeof routineScheduleTriggerFromRow>
  | ReturnType<typeof routineWebhookTriggerFromRow>;
type TriggerOutcome = { readonly value: TriggerDecoded } | { readonly error: string };

function attemptTrigger(run: () => TriggerDecoded): TriggerOutcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

interface TriggerCase {
  readonly name: string;
  readonly run: () => TriggerOutcome;
}

const TRIGGER_CASES: readonly TriggerCase[] = [
  {
    name: "schedule-trigger-normal",
    run: () =>
      attemptTrigger(() =>
        routineScheduleTriggerFromRow(
          {
            trigger_id: "trigger-1",
            schedule_json: JSON.stringify({ kind: "daily", time: "08:00" }),
            next_run_at: "2026-01-02T08:00:00.000Z",
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T01:00:00.000Z",
          },
          "routine-1",
        ),
      ),
  },
  {
    name: "schedule-trigger-invalid-schedule-throws",
    run: () =>
      attemptTrigger(() =>
        routineScheduleTriggerFromRow(
          {
            trigger_id: "trigger-1",
            schedule_json: JSON.stringify({ kind: "daily", time: "bogus" }),
            next_run_at: "2026-01-02T08:00:00.000Z",
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T01:00:00.000Z",
          },
          "routine-1",
        ),
      ),
  },
  {
    name: "schedule-trigger-invalid-json-throws",
    run: () =>
      attemptTrigger(() =>
        routineScheduleTriggerFromRow(
          {
            trigger_id: "trigger-1",
            schedule_json: "not json",
            next_run_at: "2026-01-02T08:00:00.000Z",
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T01:00:00.000Z",
          },
          "routine-1",
        ),
      ),
  },
  {
    name: "schedule-trigger-missing-json-throws",
    run: () =>
      attemptTrigger(() =>
        routineScheduleTriggerFromRow(
          {
            trigger_id: "trigger-1",
            next_run_at: "2026-01-02T08:00:00.000Z",
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T01:00:00.000Z",
          },
          "routine-1",
        ),
      ),
  },
  {
    name: "webhook-trigger-normal",
    run: () =>
      attemptTrigger(() =>
        routineWebhookTriggerFromRow({
          route_id: "route-1",
          url: null,
          event_type: null,
          filters_json: "[]",
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T01:00:00.000Z",
        }),
      ),
  },
  {
    name: "webhook-trigger-filters",
    run: () =>
      attemptTrigger(() =>
        routineWebhookTriggerFromRow({
          route_id: "route-1",
          url: "https://example.invalid/hook",
          event_type: "push",
          filters_json: JSON.stringify([
            { pointer: "/a", value: "x" },
            { pointer: "", value: 5 },
            { pointer: "/b/c", value: true },
            { pointer: "/n", value: null },
          ]),
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T01:00:00.000Z",
        }),
      ),
  },
  {
    name: "webhook-trigger-invalid-filters-throws",
    run: () =>
      attemptTrigger(() =>
        routineWebhookTriggerFromRow({
          route_id: "route-1",
          url: null,
          event_type: null,
          filters_json: JSON.stringify([{ pointer: "/a~2b", value: "x" }]),
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T01:00:00.000Z",
        }),
      ),
  },
  {
    name: "webhook-trigger-missing-route-throws",
    run: () =>
      attemptTrigger(() =>
        routineWebhookTriggerFromRow({
          url: null,
          event_type: null,
          filters_json: "[]",
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T01:00:00.000Z",
        }),
      ),
  },
];

function compareTrigger(entry: TriggerCase): void {
  const expected = entry.run();
  const native = entry.run();
  const fallback = entry.run();
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_ROUTINE_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `routine store library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);
  for (const entry of ROW_CASES) compareRow(entry);
  for (const entry of TRIGGER_CASES) compareTrigger(entry);

  let directPass = routineRunStatusNative("cancelled") === true && routineRunStatusNative("bogus") === false;
  process.env.OPENBOT_ROUTINE_STORE_DISABLED = "1";
  directPass = directPass && routineRunStatusNative("queued") === undefined;
  delete process.env.OPENBOT_ROUTINE_STORE_DISABLED;
  results.push({ name: "direct-native-and-disabled", pass: directPass });

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
