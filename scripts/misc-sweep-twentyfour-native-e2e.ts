import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { opencodeUsageWindowNative } from "../src/backend/agent/account-usage-native";
import { nullPathsNative } from "../src/backend/agent/schema-typed-arguments-native";
import { chatMessageNative } from "../src/backend/agent/side-question-native";
import { toolDefinitionsNative } from "../src/backend/agent/tool-discovery-native";
import { browserGuidanceNative } from "../src/backend/agent/tool-guidance-native";
import { operations as agentServiceOps } from "../src/backend/agent-service-native";
import { operations as appServerClientOps } from "../src/backend/app-server-client-native";
import { routedModelsNative } from "../src/backend/custom-acp-agents-native";
import { isStringListNative } from "../src/backend/mcp-server-store-native";
import { operations as museDaemonClientOps } from "../src/backend/muse-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-twentyfour-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

const guidance = browserGuidanceNative({ tool: "read", passwordVault: false, namespace: "openbot.browser" });
push(
  results,
  "browser-guidance-core",
  !!guidance && guidance.length === 1 && guidance[0]?.startsWith("Describe only a tool"),
  true,
);
const guidanceVault = browserGuidanceNative({ tool: "fill_card", passwordVault: true, namespace: "openbot.browser" });
push(
  results,
  "browser-guidance-vault",
  !!guidanceVault && guidanceVault.length === 2 && guidanceVault[1]?.includes("list_vault_items"),
  true,
);
push(
  results,
  "chat-message-yes",
  chatMessageNative({
    author: "user",
    textNonempty: true,
    itemType: "agentMessage",
    welcomeType: "welcome",
    resumeType: "resume",
    visualPrefix: "visual_",
    planType: "plan",
    subagentsType: "subs",
    quietType: "quiet",
  }),
  true,
);
push(
  results,
  "chat-message-quiet",
  chatMessageNative({
    author: "agent",
    textNonempty: true,
    itemType: "quiet",
    welcomeType: "welcome",
    resumeType: "resume",
    visualPrefix: "visual_",
    planType: "plan",
    subagentsType: "subs",
    quietType: "quiet",
  }),
  false,
);
push(
  results,
  "null-paths-object",
  nullPathsNative(
    { a: null, b: { c: [null] } },
    {
      type: "object",
      properties: {
        a: { type: ["null", "object"] },
        b: { type: "object", properties: { c: { type: "array", items: { type: "object" } } } },
      },
    },
    [],
  ),
  ["b.c.0"],
);
push(results, "null-paths-array", nullPathsNative([1, null], { type: "array", items: { type: "object" } }, []), ["1"]);
push(
  results,
  "unlisted-endpoints",
  agentServiceOps.logUnlistedEndpointsNative({
    harness: "opencode",
    defaultHarness: "opencode",
    endpoints: [
      { id: "ep1", harness: null, modelsLen: 2 },
      { id: "ep2", harness: "opencode", modelsLen: 1 },
      { id: "ep3", harness: "other", modelsLen: 1 },
    ],
    catalog: [{ provider: "opencode", id: "ep2/model-a" }],
  }),
  ["ep1"],
);
push(
  results,
  "opencode-usage-window",
  opencodeUsageWindowNative({ decodedOk: true, percent: 140, resetsMs: 1700000000000, windowDurationMins: 300 }),
  { usedPercent: 100, windowDurationMins: 300, resetsAt: 1700000000 },
);
push(
  results,
  "tool-definitions",
  toolDefinitionsNative({
    included: [{ name: "read", shape: { x: 1 } }],
    searchDescription: "Search tools.",
    catalogNames: "read, write",
    describeDescription: "Describe them.",
    callDescription: "Call them.",
    searchShape: { s: 1 },
    describeShape: { d: 2 },
    callShape: { c: 3 },
  }),
  [
    { name: "read", shape: { x: 1 } },
    { name: "tool_search", description: "Search tools. Catalog: read, write", shape: { s: 1 } },
    { name: "tool_describe", description: "Describe them.", shape: { d: 2 } },
    { name: "tool_call", description: "Call them.", shape: { c: 3 } },
  ],
);
push(
  results,
  "daemon-failure",
  museDaemonClientOps.isDaemonFailureNative({ isRecord: true, kindIsString: true, messageIsString: true }),
  true,
);
push(
  results,
  "daemon-failure-no",
  museDaemonClientOps.isDaemonFailureNative({ isRecord: true, kindIsString: false, messageIsString: true }),
  false,
);
push(
  results,
  "routed-models",
  routedModelsNative({
    configId: "cfg",
    configName: "My Agent",
    defaultModel: "auto",
    steersTurns: true,
    items: [
      { item: { model: " raw ", displayName: "Raw" }, encodedId: "cfg/raw", displayPart: "Raw", valid: true },
      { item: { model: "bad" }, encodedId: "", displayPart: "bad", valid: false },
    ],
  }),
  [{ model: "cfg/raw", displayName: "My Agent/Raw", steersTurns: true }],
);
push(
  results,
  "routed-models-empty",
  routedModelsNative({ configId: "cfg", configName: "My Agent", defaultModel: "auto", steersTurns: false, items: [] }),
  [{ model: "cfg/auto", displayName: "My Agent" }],
);
push(
  results,
  "decode-history-entry",
  appServerClientOps.decodeHistoryItemEntryNative({
    turnId: "t1",
    turnIdValid: true,
    itemIsRecord: true,
    itemType: "userMessage",
    item: {
      type: "userMessage",
      content: [
        { type: "text", text: "ctx" },
        { type: "text", text: "keep" },
      ],
    },
    keepFlags: [false, true],
  }),
  { turnId: "t1", item: { type: "userMessage", content: [{ type: "text", text: "keep" }] } },
);
push(
  results,
  "decode-history-entry-bad",
  appServerClientOps.decodeHistoryItemEntryNative({
    turnId: null,
    turnIdValid: false,
    itemIsRecord: false,
    itemType: null,
    item: null,
    keepFlags: [],
  }),
  "error:Invalid Codex history item.",
);
push(
  results,
  "string-list-yes",
  isStringListNative({ isStringValue: true, parseOk: true, items: ["a", "b"], expected: ["a", "b"] }),
  true,
);
push(
  results,
  "string-list-no",
  isStringListNative({ isStringValue: true, parseOk: true, items: ["a"], expected: ["a", "b"] }),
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
  throw new Error(`${report.failed} misc sweep twentyfour case(s) differ. See ${join(outDir, "report.json")}`);
}
