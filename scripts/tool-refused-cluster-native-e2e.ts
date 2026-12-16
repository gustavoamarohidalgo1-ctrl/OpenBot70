import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  deferredCallArgumentsNative,
  deferredCallNative,
  deferredNullValueNative,
  refusedCallTextNative,
  resolveDeferredNative,
  searchTermsFromParamsNative,
  searchTermsNative,
} from "../src/backend/agent/tool-discovery-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "tool-refused-cluster-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];
const texts = {
  envelopeKeysText: "ENVELOPE_KEYS",
  missingNameText: "MISSING_NAME",
  argumentsText: "ARGUMENTS_NOT_OBJECT",
  suggestText: "SUGGEST",
  unknownText: "UNKNOWN_TOOL",
};

push(
  results,
  "refused-envelope",
  refusedCallTextNative({
    success: false,
    hasUnrecognizedKeys: true,
    hasCustom: true,
    hasArgumentsIssue: true,
    matchName: null,
    matchCount: 0,
    ...texts,
  }),
  "ENVELOPE_KEYS",
);
push(
  results,
  "refused-custom",
  refusedCallTextNative({
    success: false,
    hasUnrecognizedKeys: false,
    hasCustom: true,
    hasArgumentsIssue: true,
    matchName: null,
    matchCount: 0,
    ...texts,
  }),
  "MISSING_NAME",
);
push(
  results,
  "refused-arguments",
  refusedCallTextNative({
    success: false,
    hasUnrecognizedKeys: false,
    hasCustom: false,
    hasArgumentsIssue: true,
    matchName: null,
    matchCount: 0,
    ...texts,
  }),
  "ARGUMENTS_NOT_OBJECT",
);
push(
  results,
  "refused-none",
  refusedCallTextNative({
    success: false,
    hasUnrecognizedKeys: false,
    hasCustom: false,
    hasArgumentsIssue: false,
    matchName: null,
    matchCount: 0,
    ...texts,
  }),
  "null",
);
push(
  results,
  "refused-suggest",
  refusedCallTextNative({
    success: true,
    hasUnrecognizedKeys: false,
    hasCustom: false,
    hasArgumentsIssue: false,
    matchName: "openbot.search_files",
    matchCount: 1,
    ...texts,
  }),
  "SUGGEST",
);
push(
  results,
  "refused-unknown-two",
  refusedCallTextNative({
    success: true,
    hasUnrecognizedKeys: false,
    hasCustom: false,
    hasArgumentsIssue: false,
    matchName: "openbot.search_files",
    matchCount: 2,
    ...texts,
  }),
  "UNKNOWN_TOOL",
);

push(
  results,
  "resolve-deferred",
  parsed(
    resolveDeferredNative({
      ok: true,
      namespace: "openbot",
      tool: "search_files",
      args: { query: "x" },
      params: { namespace: "deferred", tool: "call", arguments: { old: true } },
    }),
  ),
  { namespace: "openbot", tool: "search_files", arguments: { query: "x" } },
);
push(
  results,
  "resolve-deferred-none",
  resolveDeferredNative({ ok: false, namespace: "", tool: "", args: null, params: {} }),
  "null",
);
push(
  results,
  "deferred-null-value",
  deferredNullValueNative({ entryFound: true, argsIsRecord: true, pathsText: "a.b, c", errorText: "NULL_VALUE" }),
  "NULL_VALUE",
);
push(
  results,
  "deferred-null-clean",
  deferredNullValueNative({ entryFound: true, argsIsRecord: true, pathsText: "", errorText: "" }),
  "null",
);
push(
  results,
  "deferred-call",
  parsed(deferredCallNative({ ok: true, name: "openbot.search_files", arguments: { query: "y" } })),
  { name: "openbot.search_files", arguments: { query: "y" } },
);
push(
  results,
  "search-terms",
  parsed(searchTermsNative({ success: true, queries: ["alpha", "beta"], terms: ["alpha", "beta"], limit: 5 })),
  { queries: ["alpha", "beta"], terms: ["alpha", "beta"], limit: 5 },
);
push(
  results,
  "search-terms-from-params",
  parsed(
    searchTermsFromParamsNative({
      success: true,
      queries: ["Alpha", "Beta"],
      query: "Gamma Delta",
      limit: 5,
    }),
  ),
  { queries: ["alpha", "beta", "gamma delta"], terms: ["alpha", "beta", "gamma", "delta"], limit: 5 },
);
push(
  results,
  "search-terms-from-params-invalid",
  searchTermsFromParamsNative({ success: false, queries: [], query: null, limit: null }),
  "null",
);
push(
  results,
  "deferred-args-discovery",
  deferredCallArgumentsNative({
    isDiscovery: true,
    discoveryText: "DISCOVERY_TEXT",
    errorText: null,
    namedInCatalog: false,
    noteText: null,
  }),
  "DISCOVERY_TEXT",
);
push(
  results,
  "deferred-args-note",
  deferredCallArgumentsNative({
    isDiscovery: false,
    discoveryText: "DISCOVERY_TEXT",
    errorText: "UNKNOWN_TOOL",
    namedInCatalog: false,
    noteText: "try again",
  }),
  "UNKNOWN_TOOL try again",
);
push(
  results,
  "deferred-args-catalog",
  deferredCallArgumentsNative({
    isDiscovery: false,
    discoveryText: "DISCOVERY_TEXT",
    errorText: "UNKNOWN_TOOL",
    namedInCatalog: true,
    noteText: "try again",
  }),
  "UNKNOWN_TOOL",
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
  throw new Error(`${report.failed} tool refused cluster case(s) differ. See ${join(outDir, "report.json")}`);
}
