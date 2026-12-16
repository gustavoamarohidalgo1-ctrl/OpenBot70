import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EventEnvelope, EventFilter, EventJsonValue, WebhookReceiptReason } from "@openbot/contracts/ipc-events";
import { isJsonValue, isScalar } from "../src/backend/native-guards";
import type { NativeRecord } from "../src/backend/native-request";
import {
  EXTERNAL_EVENT_END,
  EXTERNAL_EVENT_START,
  parseEventFilters,
  validateWebhookTrigger,
  webhookMismatch,
  webhookRunInstruction,
} from "../src/backend/webhook-trigger";
import {
  callNative,
  parseEventFiltersNative,
  validateWebhookTriggerNative,
  webhookRunInstructionNative,
} from "../src/backend/webhook-trigger-native";

function webhookMismatchNative(
  request: NativeRecord<"WebhookMismatchInput", [EventFilter, EventJsonValue]>,
): Exclude<WebhookReceiptReason, "inactive"> | null | undefined {
  if (request.eventType !== null && typeof request.eventType !== "string") return undefined;
  if (typeof request.eventTypeActual !== "string") return undefined;
  if (request.alternateType !== null && typeof request.alternateType !== "string") return undefined;
  if (!isJsonValue(request.data, 0)) return undefined;
  for (const filter of request.filters) {
    if (typeof filter.pointer !== "string" || !isScalar(filter.value)) return undefined;
  }
  return callNative.decode("webhookMismatchNative", { op: "webhookMismatch", ...request });
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "webhook-trigger-native-e2e");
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

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function filtersOf(count: number): EventFilter[] {
  return Array.from({ length: count }, () => ({ pointer: "", value: null }));
}

function runValidate(eventType: string | null, filters: readonly EventFilter[]): { valid: boolean; message?: string } {
  try {
    validateWebhookTrigger(eventType, filters);
    return { valid: true };
  } catch (error) {
    return { valid: false, message: error instanceof Error ? error.message : String(error) };
  }
}

const validateCases: Array<{
  name: string;
  eventType: string | null;
  filters: EventFilter[];
  valid: boolean;
}> = [
  { name: "null-type", eventType: null, filters: [], valid: true },
  { name: "plain-type", eventType: "push", filters: [], valid: true },
  { name: "empty-type", eventType: "", filters: [], valid: false },
  { name: "blank-type", eventType: "   ", filters: [], valid: false },
  { name: "exact-256", eventType: "x".repeat(256), filters: [], valid: true },
  { name: "too-long-257", eventType: "x".repeat(257), filters: [], valid: false },
  { name: "padded-type", eventType: ` ${"x".repeat(254)} `, filters: [], valid: true },
  { name: "filters-128", eventType: "push", filters: filtersOf(128), valid: true },
  { name: "filters-129", eventType: "push", filters: filtersOf(129), valid: false },
  { name: "both-invalid", eventType: "", filters: filtersOf(129), valid: false },
  { name: "null-type-many-filters", eventType: null, filters: filtersOf(129), valid: false },
];

for (const entry of validateCases) {
  process.env.OPENBOT_WEBHOOK_TRIGGER_DISABLED = "1";
  const expected = runValidate(entry.eventType, entry.filters);
  delete process.env.OPENBOT_WEBHOOK_TRIGGER_DISABLED;
  const actual = runValidate(entry.eventType, entry.filters);
  const native = validateWebhookTriggerNative(entry.eventType, entry.filters.length, 256, 128);
  record(
    `validate:${entry.name}`,
    same(actual, expected) && actual.valid === entry.valid && native === entry.valid,
    native !== undefined,
  );
}

const mismatchCases: Array<{
  name: string;
  triggerType: string | null;
  filters: EventFilter[];
  eventType: string;
  alternateType?: string;
  data: EventJsonValue;
  expected: "event-type" | "filter" | null;
  nativeExpected: boolean;
}> = [
  {
    name: "type-match",
    triggerType: "push",
    filters: [],
    eventType: "push",
    data: {},
    expected: null,
    nativeExpected: true,
  },
  {
    name: "type-mismatch",
    triggerType: "push",
    filters: [],
    eventType: "pull",
    data: {},
    expected: "event-type",
    nativeExpected: true,
  },
  {
    name: "alternate-match",
    triggerType: "push",
    filters: [],
    eventType: "other",
    alternateType: "push",
    data: {},
    expected: null,
    nativeExpected: true,
  },
  {
    name: "alternate-miss",
    triggerType: "push",
    filters: [],
    eventType: "other",
    alternateType: "else",
    data: {},
    expected: "event-type",
    nativeExpected: true,
  },
  {
    name: "null-trigger-type",
    triggerType: null,
    filters: [],
    eventType: "anything",
    data: 5,
    expected: null,
    nativeExpected: true,
  },
  {
    name: "nested-match",
    triggerType: null,
    filters: [{ pointer: "/a/b", value: 1 }],
    eventType: "x",
    data: { a: { b: 1 } },
    expected: null,
    nativeExpected: true,
  },
  {
    name: "nested-mismatch",
    triggerType: null,
    filters: [{ pointer: "/a/b", value: 2 }],
    eventType: "x",
    data: { a: { b: 1 } },
    expected: "filter",
    nativeExpected: true,
  },
  {
    name: "root-pointer-scalar",
    triggerType: null,
    filters: [{ pointer: "", value: "x" }],
    eventType: "x",
    data: "x",
    expected: null,
    nativeExpected: true,
  },
  {
    name: "root-pointer-object",
    triggerType: null,
    filters: [{ pointer: "", value: "x" }],
    eventType: "x",
    data: { a: 1 },
    expected: "filter",
    nativeExpected: true,
  },
  {
    name: "array-index",
    triggerType: null,
    filters: [{ pointer: "/items/1", value: "b" }],
    eventType: "x",
    data: { items: ["a", "b"] },
    expected: null,
    nativeExpected: true,
  },
  {
    name: "array-leading-zero",
    triggerType: null,
    filters: [{ pointer: "/items/01", value: "b" }],
    eventType: "x",
    data: { items: ["a", "b"] },
    expected: "filter",
    nativeExpected: true,
  },
  {
    name: "array-out-of-range",
    triggerType: null,
    filters: [{ pointer: "/items/5", value: "b" }],
    eventType: "x",
    data: { items: ["a", "b"] },
    expected: "filter",
    nativeExpected: true,
  },
  {
    name: "escaped-slash",
    triggerType: null,
    filters: [{ pointer: "/a~1b", value: 5 }],
    eventType: "x",
    data: { "a/b": 5 },
    expected: null,
    nativeExpected: true,
  },
  {
    name: "escaped-tilde",
    triggerType: null,
    filters: [{ pointer: "/a~0b", value: 5 }],
    eventType: "x",
    data: { "a~b": 5 },
    expected: null,
    nativeExpected: true,
  },
  {
    name: "escaped-tilde-one",
    triggerType: null,
    filters: [{ pointer: "/a~01b", value: 5 }],
    eventType: "x",
    data: { "a~1b": 5 },
    expected: null,
    nativeExpected: true,
  },
  {
    name: "missing-key",
    triggerType: null,
    filters: [{ pointer: "/missing", value: 1 }],
    eventType: "x",
    data: { a: 1 },
    expected: "filter",
    nativeExpected: true,
  },
  {
    name: "primitive-intermediate",
    triggerType: null,
    filters: [{ pointer: "/a/b", value: 1 }],
    eventType: "x",
    data: { a: 5 },
    expected: "filter",
    nativeExpected: true,
  },
  {
    name: "multiple-filters-pass",
    triggerType: "push",
    filters: [
      { pointer: "/a", value: true },
      { pointer: "/b", value: null },
    ],
    eventType: "push",
    data: { a: true, b: null },
    expected: null,
    nativeExpected: true,
  },
  {
    name: "multiple-filters-one-fails",
    triggerType: "push",
    filters: [
      { pointer: "/a", value: true },
      { pointer: "/b", value: 1 },
    ],
    eventType: "push",
    data: { a: true, b: null },
    expected: "filter",
    nativeExpected: true,
  },
  {
    name: "pointer-no-leading-slash",
    triggerType: null,
    filters: [{ pointer: "a/b", value: 2 }],
    eventType: "x",
    data: { "": { b: 2 } },
    expected: null,
    nativeExpected: true,
  },
  {
    name: "proto-key-absent",
    triggerType: null,
    filters: [{ pointer: "/__proto__", value: 7 }],
    eventType: "x",
    data: {},
    expected: "filter",
    nativeExpected: true,
  },
  {
    name: "proto-key-present",
    triggerType: null,
    filters: [{ pointer: "/__proto__", value: 7 }],
    eventType: "x",
    data: JSON.parse('{"__proto__":7}'),
    expected: null,
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    triggerType: null,
    filters: [{ pointer: "/a", value: "café" }],
    eventType: "x",
    data: { a: "café" },
    expected: null,
    nativeExpected: false,
  },
];

for (const entry of mismatchCases) {
  const trigger = { eventType: entry.triggerType, filters: entry.filters };
  const event = { type: entry.eventType, alternateType: entry.alternateType, data: entry.data };
  process.env.OPENBOT_WEBHOOK_TRIGGER_DISABLED = "1";
  const expected = webhookMismatch(trigger, event);
  delete process.env.OPENBOT_WEBHOOK_TRIGGER_DISABLED;
  const actual = webhookMismatch(trigger, event);
  const native = webhookMismatchNative({
    eventType: entry.triggerType,
    eventTypeActual: entry.eventType,
    alternateType: entry.alternateType ?? null,
    filters: entry.filters,
    data: entry.data,
  });
  record(
    `mismatch:${entry.name}`,
    actual === expected &&
      actual === entry.expected &&
      (entry.nativeExpected ? native === entry.expected : native === undefined),
    native !== undefined,
  );
}

function envelopeOf(data: EventJsonValue): EventEnvelope {
  return {
    version: 1,
    id: "evt-1",
    routineId: "routine-1",
    type: "push",
    occurredAt: "t1",
    receivedAt: "t2",
    data,
  };
}

const instructionCases: Array<{
  name: string;
  instruction: string;
  envelope: EventEnvelope;
  dataFile: { path: string; bytes: number; preview: string } | null;
  nativeExpected: boolean;
}> = [
  {
    name: "inline-data",
    instruction: "Do it",
    envelope: envelopeOf({ a: 1, b: [true, null, "x"] }),
    dataFile: null,
    nativeExpected: true,
  },
  {
    name: "data-file",
    instruction: "Process the event",
    envelope: envelopeOf({ big: "value" }),
    dataFile: { path: "/tmp/data.json", bytes: 12345, preview: '{"big":"value"}' },
    nativeExpected: true,
  },
  {
    name: "empty-instruction",
    instruction: "",
    envelope: envelopeOf("scalar"),
    dataFile: null,
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    instruction: "Café task",
    envelope: envelopeOf({ a: 1 }),
    dataFile: null,
    nativeExpected: false,
  },
];

for (const entry of instructionCases) {
  process.env.OPENBOT_WEBHOOK_TRIGGER_DISABLED = "1";
  const expected = webhookRunInstruction(entry.instruction, entry.envelope, entry.dataFile);
  delete process.env.OPENBOT_WEBHOOK_TRIGGER_DISABLED;
  const actual = webhookRunInstruction(entry.instruction, entry.envelope, entry.dataFile);
  const native = webhookRunInstructionNative({
    instruction: entry.instruction,
    envelope: entry.envelope,
    dataFile: entry.dataFile,
    start: EXTERNAL_EVENT_START,
    end: EXTERNAL_EVENT_END,
  });
  record(
    `instruction:${entry.name}`,
    actual === expected && (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

function runParse(value: string): { kind: "ok"; value: unknown } | { kind: "error"; name: string; message: string } {
  try {
    return { kind: "ok", value: parseEventFilters(value) };
  } catch (error) {
    return {
      kind: "error",
      name: error instanceof Error ? error.name : typeof error,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

const parseCases: Array<{
  name: string;
  value: string;
  nativeExpected: boolean;
}> = [
  { name: "valid", value: '[{"pointer":"/a","value":1}]', nativeExpected: true },
  { name: "empty-array", value: "[]", nativeExpected: true },
  {
    name: "scalar-values",
    value:
      '[{"pointer":"","value":"x"},{"pointer":"/b","value":true},{"pointer":"/c","value":null},{"pointer":"/d","value":1.5}]',
    nativeExpected: true,
  },
  { name: "bad-pointer-no-slash", value: '[{"pointer":"a","value":1}]', nativeExpected: true },
  { name: "bad-pointer-escape", value: '[{"pointer":"/a~2","value":1}]', nativeExpected: true },
  { name: "object-filter-value", value: '[{"pointer":"/a","value":{"x":1}}]', nativeExpected: true },
  { name: "missing-value", value: '[{"pointer":"/a"}]', nativeExpected: true },
  { name: "not-array", value: "{}", nativeExpected: true },
  { name: "malformed-json", value: "{no-json", nativeExpected: false },
  { name: "trailing-junk", value: "[] extra", nativeExpected: false },
  { name: "big-int-value", value: '[{"pointer":"/a","value":9007199254740993}]', nativeExpected: true },
  { name: "duplicate-keys", value: '[{"pointer":"/a","pointer":"/b","value":1}]', nativeExpected: true },
  { name: "lone-surrogate", value: '[{"pointer":"/a","value":"\\ud800"}]', nativeExpected: false },
  { name: "nonascii-value", value: '[{"pointer":"/a","value":"café"}]', nativeExpected: false },
  {
    name: "pointer-too-long",
    value: JSON.stringify([{ pointer: `/${"x".repeat(2048)}`, value: 1 }]),
    nativeExpected: true,
  },
];

for (const entry of parseCases) {
  process.env.OPENBOT_WEBHOOK_TRIGGER_DISABLED = "1";
  const expected = runParse(entry.value);
  delete process.env.OPENBOT_WEBHOOK_TRIGGER_DISABLED;
  const actual = runParse(entry.value);
  const nativeText = parseEventFiltersNative(entry.value);
  record(
    `parse:${entry.name}`,
    same(actual, expected) && (entry.nativeExpected ? nativeText !== undefined : nativeText === undefined),
    nativeText !== undefined,
  );
}

let bigIntValue: unknown;
try {
  bigIntValue = parseEventFilters('[{"pointer":"/a","value":9007199254740993}]')[0]?.value;
} catch {
  bigIntValue = "threw";
}
record("parse:big-int-rounded", bigIntValue === 9007199254740992, false);

process.env.OPENBOT_WEBHOOK_TRIGGER_DISABLED = "1";
const disabledExpected = runValidate("push", []);
const disabledFacade = runValidate("push", []);
const disabledNative = validateWebhookTriggerNative("push", 0, 256, 128);
delete process.env.OPENBOT_WEBHOOK_TRIGGER_DISABLED;
record("disabled:facade-fallback", same(disabledFacade, disabledExpected) && disabledNative === undefined, false);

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
  throw new Error(`${report.failed} webhook trigger case(s) differ. See ${join(outDir, "report.json")}`);
}
