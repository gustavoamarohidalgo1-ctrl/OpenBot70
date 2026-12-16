import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import koffi from "koffi";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";
import { encodeCrmCursor, localCrmDate } from "../src/backend/crm/crm-store";
import { crmEncodeCursorJsonNative, operations as crmStoreOps } from "../src/backend/crm/crm-store-native";
import { catalogChecksum } from "../src/backend/native-operations";
import { protocolChecksum } from "../src/backend/native-protocol";
import { adapterChecksum } from "../src/backend/native-request";

const outDir = join(import.meta.dir, "..", ".openbot-build", "crm-dates-native-e2e");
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

record("local:padded", crmStoreOps.crmLocalDateNative(2026, 3, 5) === "2026-03-05", true);
record("local:december", crmStoreOps.crmLocalDateNative(2026, 12, 25) === "2026-12-25", true);
record("local:wired", localCrmDate(new Date(2026, 2, 5)) === "2026-03-05", true);
record("local:fractional-fallback", crmStoreOps.crmLocalDateNative(2026.5, 3, 5) === undefined, false);

interface MonthCase {
  readonly name: string;
  readonly date: string;
  readonly months: number;
  readonly expected: string | null;
}

const monthCases: MonthCase[] = [
  { name: "same-month", date: "2026-03-15", months: 0, expected: "2026-03-15" },
  { name: "forward", date: "2026-03-15", months: 2, expected: "2026-05-15" },
  { name: "backward", date: "2026-03-15", months: -2, expected: "2026-01-15" },
  { name: "december-to-january", date: "2026-12-15", months: 1, expected: "2027-01-15" },
  { name: "january-backward", date: "2026-01-15", months: -1, expected: "2025-12-15" },
  { name: "clamp-leap-february", date: "2024-01-31", months: 1, expected: "2024-02-29" },
  { name: "clamp-nonleap-february", date: "2026-01-31", months: 1, expected: "2026-02-28" },
  { name: "clamp-april", date: "2026-03-31", months: 1, expected: "2026-04-30" },
  { name: "year-ceiling", date: "9999-12-15", months: 1, expected: null },
  { name: "malformed-text", date: "not-a-date", months: 1, expected: null },
  { name: "short-date", date: "2026-03", months: 1, expected: null },
];

for (const entry of monthCases) {
  const native = crmStoreOps.crmAddMonthsNative(entry.date, entry.months);
  record(`months:${entry.name}`, native === entry.expected, native !== undefined);
}

record("months:fractional-fallback", crmStoreOps.crmAddMonthsNative("2026-03-15", 1.5) === undefined, false);
record("months:nanascii-fallback", crmStoreOps.crmAddMonthsNative("café", 1) === undefined, false);

record("cursor:string-key-json", crmEncodeCursorJsonNative(["2026-03-15", "abc"]) === '["2026-03-15","abc"]', true);
record("cursor:number-key-json", crmEncodeCursorJsonNative(["2026-03-15", 42]) === '["2026-03-15",42]', true);
record("cursor:escaping", crmEncodeCursorJsonNative(['a"b', "x\\y"]) === '["a\\"b","x\\\\y"]', true);
record(
  "cursor:wired-roundtrip",
  (() => {
    const encoded = encodeCrmCursor(["2026-03-15", 42]);
    const decoded = Buffer.from(encoded, "base64url").toString("utf8");
    return decoded === '["2026-03-15",42]';
  })(),
  true,
);
record("cursor:nonascii-fallback", crmEncodeCursorJsonNative(["café", "x"]) === undefined, false);

process.env.OPENBOT_CRM_DATES_DISABLED = "1";
record("operation:disabled", crmStoreOps.knownErrorKeyNative("error.crm.badCursor") === undefined, false);
record("disabled-env:local-fallback", crmStoreOps.crmLocalDateNative(2026, 3, 5) === undefined, false);
record("disabled-env:months-fallback", crmStoreOps.crmAddMonthsNative("2026-03-15", 1) === undefined, false);
record(
  "disabled-env:wired-fallback",
  localCrmDate(new Date(2026, 2, 5)) === "2026-03-05" &&
    encodeCrmCursor(["2026-03-15", 42]) === Buffer.from('["2026-03-15",42]').toString("base64url"),
  false,
);
delete process.env.OPENBOT_CRM_DATES_DISABLED;
record("operation:resume", crmStoreOps.knownErrorKeyNative("error.crm.badCursor") === true, true);
record("operation:unknown-key", crmStoreOps.knownErrorKeyNative("unknown") === false, true);
const ownership = {
  kind: "plan-update",
  planSourcePresent: true,
  paymentSourcePresent: false,
  anyPaymentSourcePresent: false,
  linkedChange: false,
};
record("operation:fields", crmStoreOps.sourceOwnsNative(ownership) === true, true);

const requestLibrary = process.env.OPENBOT_NATIVE_REQUEST_PATH;
if (requestLibrary) {
  const library = koffi.load(requestLibrary);
  const bind = library.func(
    "uint32_t openbot_native_bind_ascii_v1(const char *, const char *, const char *, const char *, const char *)",
  );
  const release = library.func("void openbot_native_release_v1(void *)");
  const value = library.func("openbot_native_value_v1", koffi.disposable("str", release), [
    "uint32_t",
    "str",
    "str",
    "str",
    "str",
  ]);
  const directory = join(import.meta.dir, "..", "native", "target", "release");
  const id = bind("openbot_crm_dates", process.env.OPENBOT_CRM_DATES_PATH ?? "", "", directory, "");
  const adapters = library.func("openbot_native_adapters_v1", koffi.disposable("str", release), []);
  const bindGroup = library.func(
    "uint32_t openbot_native_bind_group_v1(const char *, const char *, const char *, const char *, const char *, const char *)",
  );
  const groupId = (group: string, mode: string): number =>
    bindGroup(group, mode, process.env.OPENBOT_CRM_DATES_PATH ?? "", "", directory, "");
  record("adapter:checksum", adapters() === adapterChecksum(), true);
  record("adapter:library", id !== 0 && groupId("crm/crm-store", "ascii") === id, true);
  record("adapter:wrong-mode", groupId("crm/crm-store", "utf8_fixed") === 0, true);
  record("adapter:unknown", groupId("unknown", "ascii") === 0, true);
  const parseDocument = library.func("openbot_native_read_document_v1", koffi.disposable("str", release), ["str"]);
  record("document:precise", parseDocument('object\n {"n":9007199254740993} ') === '{"n":9007199254740993}', true);
  record("document:array", parseDocument("array\n[null,1]") === "[null,1]", true);
  record("document:wrong-container", parseDocument("array\n{}") === null, true);
  record("document:trailing-data", parseDocument("json\n{}{}") === null, true);
  const decodeProcess = library.func("openbot_native_process_reply_v1", koffi.disposable("str", release), ["str"]);
  const processResult = (value: string): string | null =>
    decodeProcess(`${protocolChecksum()}\ndatabaseReadResult\n${value}`);
  record("process:result", processResult('{"ok":true,"result":{},"extra":42}') === '{"ok":true,"result":{}}', true);
  record("process:error", processResult('{"ok":false,"message":"x"}') === '{"ok":false,"message":"x"}', true);
  record("process:invalid-result", processResult('{"ok":true,"result":[]}') === null, true);
  record("process:checksum", decodeProcess('old\ndatabaseReadResult\n{"ok":true,"result":{}}') === null, true);
  const checksum = library.func("openbot_native_catalog_v1", koffi.disposable("str", release), []);
  const apply = library.func("openbot_native_operation_v1", koffi.disposable("str", release), [
    "uint32_t",
    "str",
    "str",
    "str",
    "str",
  ]);
  const call = (name: string, payload: string): string | null => apply(id, "ascii", "crm/crm-store", name, payload);
  record("operation:catalog", checksum() === catalogChecksum(), true);
  const protocol = library.func("openbot_native_protocol_v1", koffi.disposable("str", release), []);
  record("protocol:checksum", protocol() === protocolChecksum(), true);
  const accepts = library.func("openbot_native_matches_record_v1", "uint8_t", ["str", "str"]);
  const valid = (name: string, input: unknown): boolean => accepts(name, JSON.stringify(input)) === 1;
  record("protocol:unknown", !valid("UnknownRecord", {}), true);
  record("protocol:invalid-json", accepts("FinishCheckGapInput", "{") === 0, true);
  record("protocol:optional", valid("FinishCheckGapInput", { verdict: "yes" }), true);
  record("protocol:nullable", valid("FinishCheckGapInput", { verdict: "yes", missing: null }), true);
  record("protocol:required", !valid("FinishCheckGapInput", { missing: null }), true);
  record("protocol:wrong-type", !valid("FinishCheckGapInput", { verdict: "yes", missing: false }), true);
  record("protocol:union-success", valid("DirectPageLimitNativeResult", { ok: true, limit: 10 }), true);
  record("protocol:union-error", valid("DirectPageLimitNativeResult", { ok: false, error: "invalid" }), true);
  record("protocol:wrong-branch", !valid("DirectPageLimitNativeResult", { ok: false, limit: 10 }), true);
  record("protocol:choice", valid("ChatEditActionNative", "undo"), true);
  record("protocol:invalid-choice", !valid("ChatEditActionNative", "invalid"), true);
  record("operation:arguments", call("knownErrorKeyNative", '{"0":"error.crm.badCursor"}') === "true", true);
  record("operation:ownership", call("sourceOwnsNative", JSON.stringify(ownership)) === "true", true);
  record("operation:unknown", call("unknown", "{}") === null, true);
  record("operation:bad-json", call("knownErrorKeyNative", "{") === null, true);
  const project = (input: string, field: string, kind: string): string | null => value(id, "ascii", field, kind, input);
  const date = JSON.stringify({ op: "addMonths", date: "2024-01-31", months: 1 });
  const invalidDate = JSON.stringify({ op: "addMonths", date: "invalid", months: 1 });
  const items = ["first", null, { id: 1 }, 42, false, ["nested"], "last", { id: 2 }];
  const mixed = JSON.stringify({ op: "jsonArray", text: JSON.stringify(items) });
  const decodeResponse = library.func("openbot_native_decode_v1", koffi.disposable("str", release), [
    "uint32_t",
    "str",
    "str",
    "str",
  ]);
  const readList = (name: string, entries: readonly unknown[]): string | null =>
    decodeResponse(id, "ascii", name, JSON.stringify({ op: "jsonArray", text: JSON.stringify(entries) }));
  record("protocol:tuple", readList("setRequestHeaderEntriesNative", [["a", "b"]]) === '[["a","b"]]', true);
  record("protocol:short-tuple", readList("setRequestHeaderEntriesNative", [["a"]]) === null, true);
  record("protocol:long-tuple", readList("setRequestHeaderEntriesNative", [["a", "b", "c"]]) === null, true);
  record("protocol:unknown-response", readList("unknown", []) === null, true);
  record(
    "protocol:list-projection",
    readList("unclaimedThreadsNative", [{ agentId: "a", threadId: "t", extra: true }]) ===
      '[{"threadId":"t","agentId":"a"}]',
    true,
  );
  record(
    "protocol:invalid-list",
    readList("unclaimedThreadsNative", [{ agentId: "a", threadId: "t" }, { agentId: "a" }]) === null,
    true,
  );
  record("projection:bind", id > 0, id > 0);
  record("projection:date", project(date, "text", "text") === '"2024-02-29"', true);
  record("projection:bad-json", project("{", "text", "text") === null, true);
  record("projection:missing-field", project(date, "absent", "nullableText") === null, true);
  record("projection:unknown-kind", project(date, "text", "unknown") === null, true);
  record("projection:wrong-kind", project(date, "text", "number") === null, true);
  record("projection:json-null", project(invalidDate, "text", "nullableText") === "null", true);
  record("projection:reject-null", project(invalidDate, "text", "text") === null, true);
  record("projection:strict-strings", project(mixed, "value", "strings") === null, true);
  record("projection:strict-records", project(mixed, "value", "records") === null, true);
  record("projection:filter-strings", project(mixed, "value", "filteredStrings") === '["first","last"]', true);
  record("projection:filter-records", project(mixed, "value", "filteredRecords") === '[{"id":1},{"id":2}]', true);

  const shape = library.func("openbot_native_shape_v1", koffi.disposable("str", release), [
    "uint32_t",
    "str",
    "str",
    "str",
    "uint8_t",
    "str",
  ]);
  const fields = (input: string, schema: string, field = "value", nullable = false): string | null =>
    shape(id, "ascii", field, schema, Number(nullable), input);
  const details = JSON.stringify({ op: "decodeDetails", value: { name: "Ada", count: 3, extra: "omit" } });
  const count = '{"count":"integer"}';
  record("shape:root", fields(date, '{"text":"text"}', "") === '{"text":"2024-02-29"}', true);
  record("shape:nested", fields(details, count) === '{"count":3}', true);
  record("shape:missing-field", fields(details, '{"absent":"nullableText"}') === null, true);
  record("shape:wrong-kind", fields(details, '{"count":"text"}') === null, true);
  record("shape:bad-schema", fields(details, "{") === null, true);
  record("shape:nullable", fields(invalidDate, count, "text", true) === "null", true);
  record("shape:reject-null", fields(invalidDate, count, "text") === null, true);

  const claude = bind("openbot_claude_helpers", process.env.OPENBOT_CLAUDE_HELPERS_PATH ?? "", "", directory, "");
  record("document:bind", claude > 0, claude > 0);
  const readDocument = library.func("openbot_native_document_v1", koffi.disposable("str", release), [
    "uint32_t",
    "str",
    "str",
    "str",
    "str",
    "str",
  ]);
  const decode = (name: string, payload: DynamicRecord, container: string): string | null =>
    readDocument(claude, "utf8_fixed_1m", "claude-helpers", name, JSON.stringify(payload), container);
  const matches = (actual: string | null, expected: unknown): boolean => {
    if (actual === null) return false;
    try {
      return isDeepStrictEqual(JSON.parse(actual), expected);
    } catch {
      return false;
    }
  };
  const message = { content: [{ type: "tool_result", tool_use_id: "call-1", content: "café" }] };
  const tools = decode("messageToolResultsNative", { 0: message }, "array");
  record("document:array", matches(tools, [{ id: "call-1", text: "café", isError: false }]), true);
  const settings = { title: 'A "quoted" title' };
  const config = decode("withoutReplacedGatewayNative", { 0: settings, 1: false, 2: [] }, "object");
  record("document:object", matches(config, settings), true);
  record("document:json-null", decode("claudeStringValueNative", { 0: "null" }, "json") === "null", true);
  record("document:reject-empty", decode("claudeStringValueNative", { 0: "" }, "json") === null, true);
  record("document:empty-as-null", decode("claudeStringValueNative", { 0: "" }, "emptyAsNull") === "null", true);
  record(
    "document:empty-string",
    claudeHelpersOps.claudeStringValueNative.document<string>("emptyAsNull", '""') === "",
    true,
  );
  record("document:empty-object", matches(decode("claudeStringValueNative", { 0: "{}" }, "emptyAsNull"), {}), true);
  record("document:empty-invalid", decode("claudeStringValueNative", { 0: "{" }, "emptyAsNull") === null, true);
  record(
    "document:empty-binding",
    claudeHelpersOps.claudeStringValueNative.document<string>("emptyAsNull", "") === null,
    true,
  );
  record("document:null-object", decode("parseStateAuthStatusNative", { 0: "{" }, "object") === "null", true);
  record("document:null-wrong-type", decode("claudeStringValueNative", { 0: "null" }, "object") === null, true);
  record("document:wrong-container", decode("messageToolResultsNative", { 0: message }, "object") === null, true);
  record("document:bad-json", decode("claudeStringValueNative", { 0: "{" }, "json") === null, true);
  record("document:non-text", decode("isUuidNative", { 0: "invalid" }, "json") === null, true);

  const fixed = library.func("openbot_native_request_utf8_fixed_1m_v1", koffi.disposable("str", release), [
    "uint32_t",
    "str",
  ]);
  const requestText = (text: string): string | null =>
    fixed(claude, JSON.stringify({ op: "trimmedValue", value: text }));
  const large = "é".repeat(64 * 1024);
  record("fixed-1m:above-64k", matches(requestText(large), { ok: true, result: { value: large } }), true);
  record("fixed-1m:byte-limit", requestText("é".repeat(512 * 1024)) === null, true);

  const wide = "界".repeat(64 * 1024);
  const wideInput = JSON.stringify({ op: "trimmedValue", value: wide });
  for (const mode of ["utf8_pixels", "utf8_pixels_growing"]) {
    const request = library.func(`openbot_native_request_${mode}_v1`, koffi.disposable("str", release), [
      "uint32_t",
      "str",
    ]);
    record(`${mode}:retry`, matches(request(claude, wideInput), { ok: true, result: { value: wide } }), true);
    record(`${mode}:projection`, matches(value(claude, mode, "value", "text", wideInput), wide), true);
  }
}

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
  throw new Error(`${report.failed} crm dates case(s) differ. See ${join(outDir, "report.json")}`);
}
