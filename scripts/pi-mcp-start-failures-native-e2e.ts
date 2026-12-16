import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { piMcpStartFailures } from "../src/backend/pi-mcp";
import { piMcpStartFailuresNative } from "../src/backend/pi-mcp-start-failures-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "pi-mcp-start-failures-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function withDisabled<T>(run: () => T): T {
  process.env.OPENBOT_PI_MCP_START_FAILURES_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_PI_MCP_START_FAILURES_DISABLED;
  }
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const keys = new Map([
  ["srv-a", "Alpha"],
  ["srv-b", "Beta"],
]);
const cases: { readonly name: string; readonly message: string }[] = [
  {
    name: "failed-with-error",
    message: "MCP servers need attention:\n  srv-a: failed: boom happened",
  },
  {
    name: "failed-no-error",
    message: "MCP servers need attention:\n  srv-b: failed",
  },
  {
    name: "needs-sign-in",
    message: "MCP servers need attention:\n  srv-a: needs sign-in",
  },
  {
    name: "unknown-key",
    message: "MCP servers need attention:\n  srv-z: failed: boom",
  },
  {
    name: "other-text",
    message: "All servers are fine.\n  srv-a: failed: boom",
  },
  {
    name: "mixed-lines",
    message: "MCP servers need attention:\nnot a failure line\n  srv-a: failed: first\n  srv-b: needs sign-in\n",
  },
  {
    name: "failed-empty-error",
    message: "MCP servers need attention:\n  srv-a: failed: ",
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const run = () => piMcpStartFailures(entry.message, keys);
  const expected = withDisabled(run);
  const native = piMcpStartFailuresNative(entry.message, keys);
  const wired = run();
  const fallback = withDisabled(run);
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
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
  throw new Error(`${report.failed} pi-mcp-start-failures case(s) differ. See ${join(outDir, "report.json")}`);
}
