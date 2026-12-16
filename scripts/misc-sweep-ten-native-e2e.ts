import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { settleLimitNative } from "../src/backend/agent/reply-mask-native";
import { providerReasonNative } from "../src/backend/agent/workflow-generation-error-native";
import { presetDimensionsNative } from "../src/backend/browser-state-shapes-native";
import { operations as cliShapesOps } from "../src/backend/cli-shapes-native";
import { hardSplitNative } from "../src/backend/messaging/messaging-chunks-native";
import { nativeAdapter } from "../src/backend/native-request";
import { counterpartRootNative } from "../src/backend/workspace-paths-native";

const callNative = nativeAdapter("agent/advertised-json-schema");
function plainJsonNative(value: unknown): string | undefined {
  const encode = (entry: unknown): object | string | number | boolean | null | undefined => {
    if (entry === undefined) return { __openbotUndefined: true };
    if (Array.isArray(entry)) return entry.map(encode);
    if (isDynamicRecord(entry))
      return Object.fromEntries(Object.entries(entry).map(([key, item]) => [key, encode(item)]));
    if (typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean" || entry === null)
      return entry;
    return undefined;
  };
  return callNative.select("text", { op: "plainJson", value: encode(value) });
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-ten-native-e2e");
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

push(results, "hard-split", hardSplitNative("abcdefghij", 4), ["abcd", "efgh", "ij"]);
push(results, "preset-desktop", presetDimensionsNative("desktop"), { width: 1440, height: 900, scale: 1 });
push(results, "preset-fill", presetDimensionsNative("fill"), null);

push(
  results,
  "settle-limit",
  settleLimitNative({
    raw: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\nrest",
    settled: 0,
    distant: 100,
    pemStart: "-----BEGIN ",
    pemEnd: "-----END ",
    pemDashes: "-----",
    longestBlock: 20000,
  }),
  100,
);
push(results, "plain-json", parsed(plainJsonNative({ a: [1, undefined, { b: null }], c: "x" })), {
  a: [1, { b: null }],
  c: "x",
});
push(results, "plain-json-undefined", plainJsonNative(undefined), "undefined");
push(
  results,
  "counterpart-agents",
  counterpartRootNative({
    agentId: "agent-1",
    legacyId: "old-1",
    baseName: "agent-1",
    parentBase: "Agents",
    grandparent: "/home/u/OpenBot",
    sep: "/",
  }),
  "/home/u/OpenBot/Bots/old-1",
);
push(
  results,
  "counterpart-none",
  counterpartRootNative({
    agentId: "agent-1",
    legacyId: "old-1",
    baseName: "other",
    parentBase: "Agents",
    grandparent: "/home/u/OpenBot",
    sep: "/",
  }),
  null,
);
push(
  results,
  "provider-reason",
  providerReasonNative({ redacted: "TypeError:  something\n broke   badly", isFixed: false, limit: 300 }),
  "something broke badly",
);
push(
  results,
  "provider-reason-fixed",
  providerReasonNative({ redacted: "some fixed text", isFixed: true, limit: 300 }),
  null,
);
push(
  results,
  "windows-lookup-fresh",
  cliShapesOps.windowsLookupFreshNative({
    settledAt: 1000,
    found: true,
    now: 2000,
    reuseMs: 600000,
    missReuseMs: 60000,
  }),
  true,
);
push(
  results,
  "windows-lookup-stale-miss",
  cliShapesOps.windowsLookupFreshNative({
    settledAt: 1000,
    found: false,
    now: 200000,
    reuseMs: 600000,
    missReuseMs: 60000,
  }),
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
  throw new Error(`${report.failed} misc sweep ten case(s) differ. See ${join(outDir, "report.json")}`);
}
