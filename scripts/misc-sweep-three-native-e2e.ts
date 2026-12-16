import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freeFitNative } from "../src/backend/agent/credit-media-plan-native";
import { operations as grokClientOps } from "../src/backend/grok-client-native";
import { operations as museDaemonClientOps } from "../src/backend/muse-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-three-native-e2e");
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

push(
  results,
  "free-fit-asked",
  parsed(
    freeFitNative({
      asked: [
        { cost: 30, job: { model: { id: "b" }, cost: 30 } },
        { cost: 10, job: { model: { id: "a" }, cost: 10 } },
      ],
      reduced: [],
    }),
  ),
  { model: { id: "a" }, cost: 10 },
);
push(
  results,
  "free-fit-reduced",
  parsed(
    freeFitNative({
      asked: [],
      reduced: [
        { cost: 5, duration: 10, job: { model: { id: "short" } } },
        { cost: 9, duration: 30, job: { model: { id: "long-cheap" } } },
        { cost: 20, duration: 30, job: { model: { id: "long-costly" } } },
      ],
    }),
  ),
  { model: { id: "long-costly" } },
);
push(results, "free-fit-none", freeFitNative({ asked: [], reduced: [] }), "null");

push(
  results,
  "grok-feature-env",
  grokClientOps.grokFeatureEnvironmentNative({
    switches: [
      { env: "GROK_FEEDBACK_ENABLED", key: "features.feedback", envSet: false },
      { env: "GROK_WORKFLOWS", key: "workflows.enabled", envSet: true },
      { env: "GROK_TURN_SUMMARY", key: "features.turn_summary", envSet: false },
    ],
    layersNull: false,
    layers: [{ features: { feedback: true } }],
  }),
  { GROK_TURN_SUMMARY: "0" },
);
push(
  results,
  "grok-mcp-startup",
  grokClientOps.grokMcpStartupEnvironmentNative({ mcpSet: false, grokSet: false, timeoutSecs: "30" }),
  { GROK_MCP_STARTUP_TIMEOUT_SECS: "30" },
);
push(
  results,
  "grok-mcp-startup-set",
  grokClientOps.grokMcpStartupEnvironmentNative({ mcpSet: true, grokSet: false, timeoutSecs: "30" }),
  {},
);
push(results, "grok-credit-direct", grokClientOps.grokCreditUsagePercentNative({ creditUsagePercent: 140 }), 100);
push(
  results,
  "grok-credit-ratio",
  grokClientOps.grokCreditUsagePercentNative({ monthlyLimit: { val: 200 }, used: { val: 50 } }),
  25,
);
push(results, "grok-credit-missing", grokClientOps.grokCreditUsagePercentNative({}), 0);
push(results, "grok-credit-bad", grokClientOps.grokCreditUsagePercentNative({ creditUsagePercent: "high" }), null);

push(
  results,
  "is-namespace",
  museDaemonClientOps.isNamespaceNative({
    type: "namespace",
    name: "openbot",
    tools: [{ type: "function", name: "search", inputSchema: { type: "object" } }],
  }),
  true,
);
push(
  results,
  "is-namespace-bad",
  museDaemonClientOps.isNamespaceNative({
    type: "namespace",
    name: "openbot",
    tools: [{ type: "function", name: "search" }],
  }),
  false,
);
push(results, "is-tool-result", museDaemonClientOps.isToolResultNative({ success: true, contentItems: [] }), true);
push(
  results,
  "is-tool-result-bad",
  museDaemonClientOps.isToolResultNative({ success: "yes", contentItems: [] }),
  false,
);
push(
  results,
  "resolve-daemon-binary",
  museDaemonClientOps.resolveDaemonBinaryNative(false, [
    { path: "/missing/bin", exists: false },
    { path: "/found/bin", exists: true },
  ]),
  "/found/bin",
);
push(
  results,
  "resolve-daemon-disabled",
  museDaemonClientOps.resolveDaemonBinaryNative(true, [{ path: "/found/bin", exists: true }]),
  null,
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
  throw new Error(`${report.failed} misc sweep three case(s) differ. See ${join(outDir, "report.json")}`);
}
