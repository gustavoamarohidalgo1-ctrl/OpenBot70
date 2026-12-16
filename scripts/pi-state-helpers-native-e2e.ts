import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { providerModelValue } from "../src/backend/encoded-model-id";
import { redactMcpModelText } from "../src/backend/mcp-redaction";
import { nativeStringFilter } from "../src/backend/native-request";
import {
  isNamespace,
  isToolResult,
  piFailureCause,
  piModelSelection,
  piRefusalReasonDecision,
  piThinkingLevels,
  piToolFilePaths,
  withOwnIds,
  withSafeModelText,
} from "../src/backend/pi-client";
import {
  isStateDaemonFailure,
  isStateNamespace,
  isStateToolResult,
  piStateFailureCause,
  piStateRefusalReasonDecision,
  piStateThinkingLevels,
  withStateOwnIds,
  withStateSafeModelText,
} from "../src/backend/pi-daemon-client";
import { piFailureCauseNative, operations as piRefusalOps } from "../src/backend/pi-refusal-native";
import { piSessionOpensAtStart } from "../src/backend/pi-session";

const outDir = join(import.meta.dir, "..", ".openbot-build", "pi-state-helpers-native-e2e");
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
const errorText = nativeStringFilter("openbot_native_pi_error_text_v1");
const sessionCwd = nativeStringFilter("openbot_native_pi_session_cwd_v1");

for (const [name, body, raw, expected] of [
  ["error", { error: "First", message: "Second" }, "First", "First"],
  ["nested", { error: { message: "Échec." }, message: "Second" }, "Échec.", "Échec"],
  ["message", { error: null, message: "  Try   later...  ", detail: "Second" }, "  Try   later...  ", "Try later"],
  ["detail", { error: {}, message: 0, detail: "Last" }, "Last", "Last"],
  ["unknown", { code: 429 }, "", null],
  ["array", [{ error: "Ignored" }], null, null],
] as const) {
  const json = JSON.stringify(body);
  const native = errorText(json);
  const nativeUsed = native !== undefined;
  const matches = !nativeUsed || native === raw;
  results.push({ name, pass: matches && piRefusalReasonDecision(json) === expected, nativeUsed });
  results.push({ name: `state-${name}`, pass: matches && piStateRefusalReasonDecision(json) === expected, nativeUsed });
}

const missing = join(outDir, "unavailable-directory");
for (const [name, header, cwd, expected] of [
  ["current", { type: "session", cwd: outDir }, outDir, true],
  ["omitted", { type: "session" }, "", true],
  ["missing", { type: "session", cwd: missing }, missing, false],
  ["wrong-type", { type: "session", cwd: null }, null, false],
  ["invalid", { type: "message" }, null, false],
] as const) {
  const session = join(outDir, `${name}.jsonl`);
  const line = JSON.stringify(header);
  const native = sessionCwd(line);
  const nativeUsed = native !== undefined;
  writeFileSync(session, `${line}\n`);
  const opens = await runCauseEffect(piSessionOpensAtStart(session));
  results.push({ name: `session-${name}`, pass: (!nativeUsed || native === cwd) && opens === expected, nativeUsed });
}

const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

push(
  results,
  "model-selection",
  parsed(
    piRefusalOps.piModelSelectionNative({
      provider: "pi",
      model: "anthropic/claude-x",
      fullValue: providerModelValue("anthropic/claude-x") ?? "",
      afterValue: providerModelValue("claude-x") ?? "",
    }),
  ),
  piModelSelection("pi", "anthropic/claude-x"),
);
push(
  results,
  "model-selection-plain",
  parsed(
    piRefusalOps.piModelSelectionNative({
      provider: "openai",
      model: "gpt-x",
      fullValue: providerModelValue("gpt-x") ?? "",
      afterValue: "",
    }),
  ),
  piModelSelection("openai", "gpt-x"),
);
push(
  results,
  "thinking-levels",
  parsed(
    piRefusalOps.piThinkingLevelsNative({ reasoning: true, thinkingLevelMap: { low: null, xhigh: "xhigh" } }, levels),
  ),
  piThinkingLevels({ reasoning: true, thinkingLevelMap: { low: null, xhigh: "xhigh" } }),
);
push(
  results,
  "state-thinking-levels",
  parsed(piRefusalOps.piThinkingLevelsNative({ reasoning: true, thinkingLevelMap: {} }, levels)),
  piStateThinkingLevels({ reasoning: true, thinkingLevelMap: {} }),
);

const namespaceValue = {
  type: "namespace",
  name: "openbot",
  tools: [{ type: "function", name: "search", inputSchema: { type: "object" } }],
};
push(results, "is-namespace", piRefusalOps.isNamespaceShapeNative(namespaceValue), isNamespace(namespaceValue));
push(
  results,
  "is-state-namespace",
  piRefusalOps.isNamespaceShapeNative(namespaceValue),
  isStateNamespace(namespaceValue),
);

const toolResult = {
  success: true,
  contentItems: [
    { type: "inputText", text: "done" },
    { type: "inputImage", imageUrl: "https://example.com/x.png" },
  ],
};
push(results, "is-tool-result", piRefusalOps.isToolResultShapeNative(toolResult), isToolResult(toolResult));
push(results, "is-state-tool-result", piRefusalOps.isToolResultShapeNative(toolResult), isStateToolResult(toolResult));
push(
  results,
  "is-daemon-failure",
  piRefusalOps.isDaemonFailureShapeNative({ kind: "busy", message: "busy now" }),
  isStateDaemonFailure({ kind: "busy", message: "busy now" }),
);

push(
  results,
  "failure-cause",
  piFailureCauseNative({ message: "503: unavailable", cause: "unknown", stopMatches: true }),
  piFailureCause("503: unavailable"),
);
push(
  results,
  "state-failure-cause",
  piFailureCauseNative({ message: null, cause: "unknown", stopMatches: false }),
  piStateFailureCause(null),
);

push(
  results,
  "safe-model-text",
  parsed(
    piRefusalOps.withSafeModelTextNative({
      safe: { type: "agentMessage", text: "redacted", extra: 1 },
      applies: true,
      text: redactMcpModelText("secret", ["secret"]),
      summary: null,
    }),
  ),
  withSafeModelText({ type: "agentMessage", text: "redacted", extra: 1 }, { type: "agentMessage", text: "secret" }, [
    "secret",
  ]),
);
push(
  results,
  "state-safe-model-text",
  parsed(
    piRefusalOps.withSafeModelTextNative({
      safe: { type: "reasoning", summary: ["redacted"] },
      applies: true,
      text: null,
      summary: [redactMcpModelText("secret", ["secret"])],
    }),
  ),
  withStateSafeModelText({ type: "reasoning", summary: ["redacted"] }, { type: "reasoning", summary: ["secret"] }, [
    "secret",
  ]),
);
push(
  results,
  "own-ids",
  parsed(
    piRefusalOps.withOwnIdsNative({ safe: { itemId: "old" }, id: "id-1", itemId: "item-9", nestedId: "nested-1" }),
  ),
  withOwnIds({ itemId: "old" }, { id: "id-1", itemId: "item-9", item: { id: "nested-1" } }),
);
push(
  results,
  "state-own-ids",
  parsed(
    piRefusalOps.withOwnIdsNative({ safe: { item: { id: "old" } }, id: "id-2", itemId: null, nestedId: "nested-2" }),
  ),
  withStateOwnIds({ item: { id: "old" } }, { id: "id-2", item: { id: "nested-2" } }),
);

push(
  results,
  "tool-file-paths",
  parsed(
    piRefusalOps.piToolFilePathsNative({
      tool: "read",
      path: "notes.txt",
      isHome: false,
      resolvedHome: resolve(homedir(), ""),
      resolvedCwd: resolve("/work", "notes.txt"),
    }),
  ),
  piToolFilePaths("read", { path: "notes.txt" }, "/work"),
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
  throw new Error(`${report.failed} pi state helper case(s) differ. See ${join(outDir, "report.json")}`);
}
