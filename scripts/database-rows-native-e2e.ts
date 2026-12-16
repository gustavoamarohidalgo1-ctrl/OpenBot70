import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  checkedColumn,
  databaseRow,
  databaseRows,
  decodeConversationThreadRow,
  decodeThreadAgentRow,
  errorCode,
  objectValue,
  optionalNumberColumn,
  optionalStringColumn,
  placeholders,
  readColumns,
  requiredEventRow,
  requiredNumberColumn,
  requiredStringColumn,
} from "../src/backend/database/database-rows";
import {
  type DatabaseEventRowNative,
  databaseAgentRowNative,
  databaseColumnNative,
  databaseColumnsNative,
  databaseErrorCodeNative,
  databasePlaceholdersNative,
  databaseRowShapeNative,
  databaseThreadRowNative,
} from "../src/backend/database/database-rows-native";
import { finiteNumbers } from "../src/backend/native-guards";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("database/database-rows", () =>
  resolve(import.meta.dirname, "../native/target/release"),
);

function databaseEventRowNative(
  row: DynamicRecord,
): DatabaseEventRowNative | { readonly invalidColumn: string } | undefined {
  if (!finiteNumbers(row)) return undefined;
  const result = callNative.decode("databaseEventRowNative", { op: "eventRow", row });
  if (!result) return undefined;
  if (!result.ok) return { invalidColumn: result.column };
  return {
    sequence: result.sequence,
    event_type: result.eventType,
    occurred_at: result.occurredAt,
    payload_json: result.payloadJson,
  };
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "database-rows-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function outcome(run: () => unknown): string {
  try {
    return `ok:${JSON.stringify(run())}`;
  } catch (error) {
    return `err:${error instanceof Error ? error.message : "unknown"}`;
  }
}

interface ShapeCase {
  readonly name: string;
  readonly value: unknown;
  readonly expected: string;
}

const shapeCases: ShapeCase[] = [
  { name: "record", value: { a: 1 }, expected: "record" },
  { name: "array", value: [1, 2], expected: "array" },
  { name: "null", value: null, expected: "other" },
  { name: "string", value: "x", expected: "other" },
  { name: "number", value: 7, expected: "other" },
  { name: "undefined", value: undefined, expected: "other" },
];

for (const entry of shapeCases) {
  const native = databaseRowShapeNative(entry.value);
  record(`shape:${entry.name}`, native === entry.expected, native !== undefined);
}

interface ColumnCase {
  readonly name: string;
  readonly row: DynamicRecord;
  readonly kindExpected: string;
}

const columnCases: ColumnCase[] = [
  { name: "string", row: { a: "text" }, kindExpected: "string" },
  { name: "number", row: { a: 42 }, kindExpected: "number" },
  { name: "null-value", row: { a: null }, kindExpected: "null" },
  { name: "boolean", row: { a: true }, kindExpected: "boolean" },
  { name: "missing", row: {}, kindExpected: "null" },
  { name: "array-value", row: { a: [1] }, kindExpected: "other" },
];

for (const entry of columnCases) {
  const native = databaseColumnNative(entry.row, "a");
  record(`column:${entry.name}`, native?.kind === entry.kindExpected, native !== undefined);
}

function invalidColumnName(value: object | undefined): string | null {
  if (!value) return "missing-native";
  const column = isDynamicRecord(value) ? value.invalidColumn : undefined;
  return typeof column === "string" ? column : "ok";
}

record(
  "eventrow:valid",
  (() => {
    const native = databaseEventRowNative({
      sequence: 3,
      event_type: "thread.started",
      occurred_at: "2026-01-01T00:00:00.000Z",
      payload_json: "{}",
    });
    return (
      native !== undefined &&
      "sequence" in native &&
      native.sequence === 3 &&
      native.event_type === "thread.started" &&
      native.occurred_at === "2026-01-01T00:00:00.000Z" &&
      native.payload_json === "{}"
    );
  })(),
  true,
);
record(
  "eventrow:bad-sequence-first",
  invalidColumnName(databaseEventRowNative({ sequence: "x", event_type: 1, occurred_at: 2, payload_json: 3 })) ===
    "sequence",
  true,
);
record(
  "eventrow:bad-event-type",
  invalidColumnName(databaseEventRowNative({ sequence: 1, event_type: 1, occurred_at: "t", payload_json: "{}" })) ===
    "event_type",
  true,
);
record(
  "eventrow:missing-payload",
  invalidColumnName(databaseEventRowNative({ sequence: 1, event_type: "e", occurred_at: "t" })) === "payload_json",
  true,
);
record(
  "threadrow:valid-null-active",
  (() => {
    const native = databaseThreadRowNative({ active_turn_id: null, last_event_sequence: 9 });
    return (
      native !== undefined &&
      "last_event_sequence" in native &&
      native.last_event_sequence === 9 &&
      native.active_turn_id === null
    );
  })(),
  true,
);
record(
  "threadrow:bad-active",
  invalidColumnName(databaseThreadRowNative({ active_turn_id: 5, last_event_sequence: 9 })) === "active_turn_id",
  true,
);
record(
  "threadrow:bad-last",
  invalidColumnName(databaseThreadRowNative({ active_turn_id: "t", last_event_sequence: "x" })) ===
    "last_event_sequence",
  true,
);
record(
  "agentrow:valid",
  (() => {
    const native = databaseAgentRowNative({ agent_id: "agent-1" });
    return native !== undefined && "agent_id" in native && native.agent_id === "agent-1";
  })(),
  true,
);
record("agentrow:bad", invalidColumnName(databaseAgentRowNative({ agent_id: 5 })) === "agent_id", true);

record("placeholders:zero", databasePlaceholdersNative(0) === "", true);
record("placeholders:one", databasePlaceholdersNative(1) === "?", true);
record("placeholders:five", databasePlaceholdersNative(5) === "?, ?, ?, ?, ?", true);
record("placeholders:negative-fallback", databasePlaceholdersNative(-1) === undefined, false);
record("placeholders:fractional-fallback", databasePlaceholdersNative(1.5) === undefined, false);

record("errorcode:string", databaseErrorCodeNative({ code: "SQLITE_BUSY" }) === "SQLITE_BUSY", true);
record("errorcode:null-code", databaseErrorCodeNative({ code: null }) === null, true);
record("errorcode:number-code", databaseErrorCodeNative({ code: 5 }) === null, true);
record("errorcode:not-record", databaseErrorCodeNative("boom") === null, true);
record("errorcode:array", databaseErrorCodeNative([{ code: "x" }]) === null, true);

record("nan-column-fallback", databaseColumnNative({ a: Number.NaN }, "a") === undefined, false);
record("nonascii-column-fallback", databaseColumnNative({ a: "café" }, "a") === undefined, false);

record("wired:required-string-ok", outcome(() => requiredStringColumn({ a: "text" }, "a")) === 'ok:"text"', true);
record(
  "wired:required-string-bad",
  outcome(() => requiredStringColumn({ a: 5 }, "a")) === "err:Invalid SQLite column a.",
  true,
);
record("wired:required-number-ok", outcome(() => requiredNumberColumn({ a: 42 }, "a")) === "ok:42", true);
record("wired:optional-string-null", outcome(() => optionalStringColumn({ a: null }, "a")) === "ok:null", true);
record("wired:optional-string-missing", outcome(() => optionalStringColumn({}, "a")) === "ok:null", true);
record(
  "wired:optional-number-bad",
  outcome(() => optionalNumberColumn({ a: "x" }, "a")) === "err:Invalid SQLite column a.",
  true,
);
record(
  "wired:checked-column-ok",
  outcome(() => checkedColumn({ a: "ready" }, "a", ["ready", "busy"] as const)) === 'ok:"ready"',
  true,
);
record(
  "wired:checked-column-bad",
  outcome(() => checkedColumn({ a: "other" }, "a", ["ready", "busy"] as const)) === "err:Invalid SQLite column a.",
  true,
);
record(
  "wired:event-row-bad-first-column",
  outcome(() => requiredEventRow({ sequence: "x", event_type: 1, occurred_at: "t", payload_json: "{}" })) ===
    "err:Invalid SQLite column sequence.",
  true,
);
record("wired:thread-row-null", outcome(() => decodeConversationThreadRow(null)) === "ok:null", true);
record(
  "wired:thread-row-bad-active",
  outcome(() => decodeConversationThreadRow({ active_turn_id: 5, last_event_sequence: 9 })) ===
    "err:Invalid SQLite column active_turn_id.",
  true,
);
record(
  "wired:agent-row-ok",
  outcome(() => decodeThreadAgentRow({ agent_id: "agent-1" })) === 'ok:{"agent_id":"agent-1"}',
  true,
);
record(
  "wired:rows-bad-index",
  outcome(() => databaseRows([{ a: 1 }, "x"])) === "err:Invalid SQLite row at index 1.",
  true,
);
record("wired:rows-not-array", outcome(() => databaseRows({ a: 1 })) === "err:Invalid SQLite result set.", true);
record("wired:placeholders", outcome(() => placeholders([1, 2, 3])) === 'ok:"?, ?, ?"', true);
record("wired:error-code", outcome(() => errorCode({ code: "SQLITE_BUSY" })) === 'ok:"SQLITE_BUSY"', true);
record(
  "wired:row-and-object-value",
  outcome(() => databaseRow({ a: 1 }) !== null && objectValue([1]) === null) === "ok:true",
  true,
);
record("wired:nonascii-value-fallback", outcome(() => requiredStringColumn({ a: "café" }, "a")) === 'ok:"café"', false);

const wait = {
  wait_id: "wait",
  agent_id: "agent",
  note: "ready",
  request_delivery_id: "delivery",
  request_text: "continue",
  routine_id: null,
  created_at: "2026-12-11",
  woken_at: null,
  wake_delivery_id: null,
};
const projection = databaseColumnsNative(wait, "columns.toWait");
record(
  "columns:wait",
  projection?.id === "wait" && projection.requestMessageId === "delivery" && projection.wokenAt === null,
  projection !== undefined,
);
record(
  "columns:first-invalid",
  outcome(() => readColumns({ ...wait, agent_id: 42, note: null }, "columns.toWait")) ===
    "err:Invalid SQLite column agent_id.",
  false,
);
record("columns:unicode", readColumns({ ...wait, note: "café" }, "columns.toWait").note === "café", false);
record(
  "columns:disabled",
  databaseColumnsNative(wait, "columns.toWait") === undefined && readColumns(wait, "columns.toWait").id === "wait",
  false,
);
record("disabled-env:shape-fallback", databaseRowShapeNative({ a: 1 }) === undefined, false);
record(
  "disabled-env:wired-still-works",
  outcome(() => requiredStringColumn({ a: "text" }, "a")) === 'ok:"text"',
  false,
);

const failed = results.filter((entry) => !entry.pass);
const report = {
  total: results.length,
  failed: failed.length,
  nativeUsed: results.filter((entry) => entry.nativeUsed).length,
  cases: results,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(
  `${JSON.stringify({ total: report.total, failed: report.failed, nativeUsed: report.nativeUsed }, null, 2)}\n`,
);
if (report.failed > 0) {
  throw new Error(`${report.failed} database rows case(s) differ. See ${join(outDir, "report.json")}`);
}
