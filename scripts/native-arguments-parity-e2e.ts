import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import koffi from "koffi";
import catalog from "../native/openbot-native/operations.json";
import protocol from "../native/openbot-native/protocol.json";
import providers from "../native/openbot-native/providers.json";
import queries from "../native/openbot-native/queries.json";
import tools from "../native/openbot-native/tools.json";
import { vaultRequestFormSpecNative } from "../src/backend/agent/prompts-native";
import {
  abandonStartDecisionNative,
  pumpDecisionNative,
} from "../src/backend/agent-data/agent-database-supervisor-native";
import { operations as agentTablesSqlOps } from "../src/backend/agent-data/agent-tables-sql-native";
import { nativeAdapter } from "../src/backend/native-request";

const callNative2 = nativeAdapter("agent-data/scan-statement");
interface ScannedStatementNative {
  readonly words: string[];
  readonly hasTrailingStatement: boolean;
  readonly unterminated: boolean;
  readonly placeholders: number | null;
}
const scanStatementAllNative: (sql: string) => ScannedStatementNative | undefined =
  callNative2.api.scanStatementAllNative;

import { catalogChecksum } from "../src/backend/native-operations";
import { nativeLibrary, nativeStringFilter } from "../src/backend/native-request";
import { acpLaunch, providerInitialState } from "../src/backend/provider-catalog";
import { compactDiscoveryTools } from "../src/backend/tool-descriptions";

const directory = resolve(import.meta.dirname, "../.openbot-build/native-arguments-parity-e2e");
mkdirSync(directory, { recursive: true });
const suffix = process.platform === "win32" ? ".dll" : process.platform === "darwin" ? ".dylib" : ".so";
const fixturePath = resolve(directory, `arguments-fixture${suffix}`);
execFileSync(
  "rustc",
  [
    "--edition=2024",
    "--crate-type=cdylib",
    resolve(import.meta.dirname, "native-arguments-fixture.rs"),
    "-o",
    fixturePath,
  ],
  { cwd: directory },
);
const fileName = process.platform === "win32" ? "openbot_native.dll" : `libopenbot_native${suffix}`;
const path =
  process.env.OPENBOT_NATIVE_REQUEST_PATH || resolve(import.meta.dirname, "../native/target/release", fileName);
const fixture = koffi.load(fixturePath);
const last = fixture.func("const char *openbot_arguments_fixture_last()");
const lib = koffi.load(path);
const bind = lib.func(
  "uint32_t openbot_native_bind_ascii_v1(const char *, const char *, const char *, const char *, const char *)",
);
const release = lib.func("void openbot_native_release_v1(void *)");
const id = bind("openbot_arguments_fixture", fixturePath, "", "", "");
assert.ok(id > 0);
const digest = lib.func("openbot_native_catalog_v1", koffi.disposable("str", release), []);
assert.equal(digest(), catalogChecksum());
const apply = lib.func("openbot_native_operation_v1", koffi.disposable("str", release), [
  "uint32_t",
  "str",
  "str",
  "str",
  "str",
]);

const resolveOperation = lib.func("uint32_t openbot_native_resolve_operation_v1(const char *, const char *)");
const invoke = lib.func("openbot_native_invoke_operation_v1", koffi.disposable("str", release), [
  "uint32_t",
  "str",
  "uint32_t",
  "str",
  "str",
]);
assert.equal(resolveOperation("missing", "absent"), 0);
assert.equal(invoke(id, "utf8_fixed", 0, "[]", null), null);
assert.equal(invoke(id, "utf8_fixed", 4294967295, "[]", null), null);

type Operation = {
  slots?: Record<string, Record<string, boolean>>;
  fields?: object;
  op: string;
  args?: Record<string, { name: string }>;
  guards?: Record<string, string>;
  unicodeOp?: string;
};
const operations: Record<string, Record<string, Operation>> = catalog;
const samples: Record<string, string | number | boolean | null | { key: string }> = {
  nonnegative: 3,
  isInteger: -2,
  isFinite: 1.25,
  string: "text",
  boolean: false,
  isOptionalScalar: null,
  nullableString: null,
  isDynamicRecord: { key: "value" },
};
let plans = 0;
let tuples = 0;
const handles = new Set<number>();
let guards = 0;
let omissions = 0;
for (const [group, entries] of Object.entries(operations)) {
  for (const [name, spec] of Object.entries(entries)) {
    const handle: number = resolveOperation(group, name);
    assert.ok(handle > 0);
    assert.equal(resolveOperation(group, name), handle);
    assert.equal(handles.has(handle), false);
    handles.add(handle);
    if (spec.slots) {
      const names = Object.values(spec.slots).map((field) => Object.keys(field)[0]);
      assert.deepEqual(new Set(names), new Set(Object.keys(spec.fields ?? {})));
      const values = names.map((key, i) => [key, null, false, 0, "á"][i % 5]);
      const fields = Object.fromEntries(names.map((key, i) => [key, values[i]]));
      const expected = `${JSON.stringify({ op: spec.op, ...fields })}\n`;
      const named = apply(id, "utf8_fixed", group, name, JSON.stringify(fields));
      assert.equal(last(), expected);
      assert.equal(invoke(id, "utf8_fixed", handle, JSON.stringify(values), null), named);
      assert.equal(last(), expected);
      assert.equal(invoke(id, "utf8_fixed", handle, "[]", null), null);
      assert.equal(last(), expected);
      tuples++;
    }
    if (!spec.args) continue;
    const keys = Object.values(spec.args).map((entry) => entry.name);
    const ordered = keys.map((key, i) => {
      const rule = spec.guards?.[String(i)];
      if (rule) return samples[rule];
      if (i === 0 && spec.unicodeOp) return "café";
      return [`${key} 🐚`, null, false, 0, { key }, [i]][i % 6];
    });
    const indexed = Object.fromEntries(ordered.entries());
    const op = spec.unicodeOp ?? spec.op;
    const expected = `${JSON.stringify({ op, ...Object.fromEntries(keys.map((key, i) => [key, ordered[i]])) })}\n`;
    const run = (input: unknown) => apply(id, "utf8_fixed", group, name, JSON.stringify(input));
    run(indexed);
    assert.equal(last(), expected, `${group}.${name} with indexed arguments`);
    const answer = run(ordered);
    assert.equal(invoke(id, "utf8_fixed", handle, JSON.stringify(ordered), null), answer);
    assert.equal(last(), expected, `${group}.${name} with ordered arguments`);
    assert.equal(run([...ordered, "extra"]), null);
    assert.equal(last(), expected);
    plans++;
    if (spec.guards) {
      const bad = [...ordered];
      const slot = Object.keys(spec.guards)[0];
      if (slot !== undefined) {
        bad[Number(slot)] = [];
        assert.equal(run(bad), null);
        assert.equal(last(), expected);
        guards++;
      }
    } else if (keys.length && !spec.unicodeOp) {
      run({});
      assert.equal(last(), `${JSON.stringify({ op })}\n`);
      omissions++;
    }
  }
}
assert.ok(plans > 0 && guards > 0 && omissions > 0);
assert.equal(agentTablesSqlOps.agentTableQuoteAllNative('a"b'), 'a""b');
assert.deepEqual(scanStatementAllNative("SELECT ?"), {
  words: ["select"],
  hasTrailingStatement: false,
  unterminated: false,
  placeholders: 1,
});
const flags = { guardBlocked: false, waitingToRetry: false, hostReady: true, nextPresent: true, timedOut: false };
for (const [change, code] of [
  [{}, "proceed"],
  [{ timedOut: true }, "timedOut"],
  [{ nextPresent: false }, "noNext"],
  [{ hostReady: false }, "hostNotReady"],
  [{ waitingToRetry: true }, "settleAllFailed"],
  [{ guardBlocked: true }, "guardReturn"],
] as const) {
  assert.equal(pumpDecisionNative({ ...flags, ...change })?.code, code);
}
const retry = abandonStartDecisionNative({
  generationMatches: true,
  disposed: false,
  nextFailures: 4,
  baseDelayMs: 50,
  maxDelayMs: 180,
});
assert.equal(retry?.proceed, true);
assert.equal(retry?.retryAfterMs, 180);
const disabled = process.env.OPENBOT_AGENT_DATABASE_SUPERVISOR_DISABLED;
try {
  process.env.OPENBOT_AGENT_DATABASE_SUPERVISOR_DISABLED = "1";
  assert.equal(pumpDecisionNative(flags), undefined);
} finally {
  if (disabled === undefined) delete process.env.OPENBOT_AGENT_DATABASE_SUPERVISOR_DISABLED;
  else process.env.OPENBOT_AGENT_DATABASE_SUPERVISOR_DISABLED = disabled;
}
function digestOf(value: typeof providers | typeof queries | typeof tools) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
const providerCatalog = nativeStringFilter("openbot_native_provider_catalog_v1");
const providerHash = digestOf(providers);
const stateNames = [
  "acpTurn",
  "acpThread",
  "acpReplay",
  "acpDaemonThread",
  "piTurn",
  "claudeTurn",
  "claudeThread",
  "runningTurn",
  "voiceSession",
] as const;
assert.equal(stateNames.length, Object.keys(providers.states).length);
const prior = process.env.OPENBOT_PROVIDER_CATALOG_DISABLED;
try {
  for (const key of stateNames) {
    const raw = providerCatalog(JSON.stringify([providerHash, "initialState", [key]]));
    assert.ok(raw);
    assert.deepEqual(Object.keys(JSON.parse(raw)), Object.keys(providers.states[key]));
    process.env.OPENBOT_PROVIDER_CATALOG_DISABLED = "0";
    const first = providerInitialState(key);
    const second = providerInitialState(key);
    assert.deepEqual(first, second);
    const values = Object.values(second);
    for (const [index, value] of Object.values(first).entries()) {
      if (value && typeof value === "object") assert.notEqual(values[index], value);
    }
    process.env.OPENBOT_PROVIDER_CATALOG_DISABLED = "1";
    assert.deepEqual(providerInitialState(key), first);
  }
  for (const provider of ["opencode", "antigravity"] as const) {
    for (const role of ["agent", "profile"] as const) {
      const native = providerCatalog(JSON.stringify([providerHash, "acpLaunch", [provider, role]]));
      assert.ok(native);
      process.env.OPENBOT_PROVIDER_CATALOG_DISABLED = "1";
      assert.deepEqual(JSON.parse(native), acpLaunch(provider, role));
    }
  }
} finally {
  if (prior === undefined) delete process.env.OPENBOT_PROVIDER_CATALOG_DISABLED;
  else process.env.OPENBOT_PROVIDER_CATALOG_DISABLED = prior;
}
const readRows = nativeStringFilter("openbot_native_read_rows_v1");
const sampleRows = [
  { thread_id: "a", turn_id: "1" },
  { thread_id: "b", turn_id: "2" },
  { thread_id: "a", turn_id: "3" },
];
assert.equal(
  readRows(JSON.stringify(["runningTurns", sampleRows])),
  JSON.stringify([
    ["a", ["1", "3"]],
    ["b", ["2"]],
  ]),
);
assert.equal(
  readRows(
    JSON.stringify([
      "replyIds",
      [
        ["a", "b"],
        ["b", "c"],
        ["d", "c"],
      ],
    ]),
  ),
  JSON.stringify(["c"]),
);
assert.equal(
  readRows(JSON.stringify(["usageSlots", [900000, 0, 1, 900000, -1, -899999, 900000]])),
  JSON.stringify([0, 0, 2, 3, 3, 2]),
);
assert.equal(readRows(JSON.stringify(["usageSlots", [0, 999]])), null);
const sql = nativeStringFilter("openbot_native_read_query_v1");
const queryHash = digestOf(queries);
const ordered = queries["conversationQueries.orderedThreadMessages"];
const fragments: Record<string, string> = {
  source: ordered.lines.join("\n"),
  keys: ordered.columns.join(", "),
  desc: ordered.columns.map((key) => `${key} DESC`).join(", "),
  filter: "AND message_id = ?",
};
let orderedQueries = 0;
for (const [key, query] of Object.entries(queries)) {
  if (!("order" in query)) continue;
  const expected = query.lines
    .join("\n")
    .replace(/@\{(\d+)\}/gu, (_, slot: string) => fragments[query.order[Number(slot)] ?? ""] ?? "");
  assert.equal(sql(JSON.stringify([queryHash, `ordered:${key}`, [fragments.filter]])), expected);
  orderedQueries++;
}
assert.ok(orderedQueries > 0);
const writer = nativeStringFilter("openbot_native_writer_fields_v1");
const layout = protocol.records.PersistConversationChangesNativeInput;
const rawPlan = writer(JSON.stringify(layout));
assert.ok(rawPlan);
const plan: [string, string][] = JSON.parse(rawPlan);
assert.deepEqual(
  plan.map(([key]) => key),
  Object.keys(layout.readonlyShape),
);
const delivery = nativeLibrary("agent/delivery-prompts");
assert.deepEqual(
  delivery.select("numbers", {
    op: "tagPositions",
    recipient: "one",
    references: [
      ["agent", "one"],
      ["agent", "two"],
      ["agent", "two"],
      ["agent", "three"],
    ],
  }),
  [1, 3],
);
const form = vaultRequestFormSpecNative({ kind: "login", title: "Login", website: "example.com" });
assert.ok(form && typeof form === "object");
const catalogTools = nativeStringFilter("openbot_native_tool_catalog_v1");
const compact = catalogTools(JSON.stringify([digestOf(tools), "compact", {}]));
assert.ok(compact);
assert.deepEqual(compactDiscoveryTools(), JSON.parse(compact));
const report = `${JSON.stringify(
  {
    plans,
    handles: handles.size,
    tuples,
    states: stateNames.length,
    orderedQueries,
    writerFields: plan.length,
    compactTools: compactDiscoveryTools().length,
    tags: true,
    vault: true,
    guards,
    omissions,
    agentTables: true,
    scanStatement: true,
    supervisor: true,
  },
  null,
  2,
)}\n`;
writeFileSync(resolve(directory, "report.json"), report);
process.stdout.write(report);
