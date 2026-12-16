import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDiscoveryQualified, mayNameMcpTool } from "../src/backend/agent/tool-catalog";
import { isDiscoveryQualifiedNative, mayNameMcpToolNative } from "../src/backend/agent/tool-catalog-discovery-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "tool-catalog-discovery-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
  readonly expected: boolean;
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: Case[] = [
  {
    name: "has-real-tool",
    run: () => mayNameMcpTool(["openbot.tool_search", "srv.do_thing"]),
    native: () => mayNameMcpToolNative(["openbot.tool_search", "srv.do_thing"], [true, false]),
    expected: true,
  },
  {
    name: "only-discovery",
    run: () => mayNameMcpTool(["openbot.tool_search", "openbot.tool_call"]),
    native: () => mayNameMcpToolNative(["openbot.tool_search", "openbot.tool_call"], [true, true]),
    expected: false,
  },
  {
    name: "empty-names",
    run: () => mayNameMcpTool([]),
    native: () => mayNameMcpToolNative([], []),
    expected: false,
  },
  {
    name: "qualified-search",
    run: () => isDiscoveryQualified("openbot.tool_search"),
    native: () => isDiscoveryQualifiedNative("openbot.tool_search"),
    expected: true,
  },
  {
    name: "qualified-other",
    run: () => isDiscoveryQualified("openbot.tool_other"),
    native: () => isDiscoveryQualifiedNative("openbot.tool_other"),
    expected: false,
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const wired = entry.run();
  const native = entry.native();
  const pass = matches(wired, entry.expected) && matches(native, entry.expected);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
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
  throw new Error(
    `${report.failed} tool-catalog-discovery-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
