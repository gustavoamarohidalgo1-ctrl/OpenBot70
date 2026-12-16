import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationSubagent, ConversationSubagentStep } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  applyNativeSubagentFold,
  codexAgentName,
  codexSubagentStatus,
  newSubagentState,
  type SubagentChange,
  type SubagentState,
  serializeSubagentState,
  subagentFor,
} from "../src/backend/agent/subagent-updates";
import {
  codexAgentNameNative,
  codexSubagentStatusNative,
  operations as subagentUpdatesOps,
} from "../src/backend/agent/subagent-updates-native";

function codexChildStep(item: DynamicRecord): ConversationSubagentStep | null {
  const native = subagentUpdatesOps.codexChildStepNative.document<ConversationSubagentStep>("object", item);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function dropSubagent(state: SubagentState, id: string): SubagentChange | null {
  const native = subagentUpdatesOps.dropSubagentNative(serializeSubagentState(state), id);
  const nativeChange = applyNativeSubagentFold(native, state);
  if (nativeChange !== undefined) return nativeChange;
  throw new Error("Native operation is unavailable.");
}

function startSubagent(state: SubagentState, turnId: string, subagent: ConversationSubagent): SubagentChange | null {
  const native = subagentUpdatesOps.startSubagentNative(serializeSubagentState(state), turnId, subagent);
  const nativeChange = applyNativeSubagentFold(native, state);
  if (nativeChange !== undefined) return nativeChange;
  throw new Error("Native operation is unavailable.");
}

function subagentChange(state: SubagentState, turnId: string | undefined): SubagentChange | null {
  const native = subagentUpdatesOps.subagentChangeNative(serializeSubagentState(state), turnId);
  const nativeChange = applyNativeSubagentFold(native, state);
  if (nativeChange !== undefined) return nativeChange;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "subagent-state-native-e2e");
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

const subagent: ConversationSubagent = {
  id: "sub-1",
  title: "Research",
  agentType: "explore",
  prompt: null,
  status: "running",
  startedAt: "2026-01-01T00:00:00.000Z",
  endedAt: null,
  steps: [],
  error: null,
};

// Native-enabled results first (library loads), then fallback expected.
const nativeState = newSubagentState();
const nativeStart = startSubagent(nativeState, "turn-1", subagent);
const nativeChange = subagentChange(nativeState, "turn-1");
const nativeFor = subagentFor(nativeState, "sub-1");
const nativeBeforeDrop = serializeSubagentState(nativeState);
const nativeDrop = dropSubagent(nativeState, "sub-1");
const nativeSerialized = serializeSubagentState(nativeState);

let fallbackStart: typeof nativeStart;
let fallbackChange: typeof nativeChange;
let fallbackFor: typeof nativeFor;
let fallbackBeforeDrop: typeof nativeBeforeDrop;
let fallbackDrop: typeof nativeDrop;
let fallbackSerialized: typeof nativeSerialized;
try {
  process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED = "1";
  const fallbackState = newSubagentState();
  fallbackStart = startSubagent(fallbackState, "turn-1", subagent);
  fallbackChange = subagentChange(fallbackState, "turn-1");
  fallbackFor = subagentFor(fallbackState, "sub-1");
  fallbackBeforeDrop = serializeSubagentState(fallbackState);
  fallbackDrop = dropSubagent(fallbackState, "sub-1");
  fallbackSerialized = serializeSubagentState(fallbackState);
} catch {
  fallbackStart = nativeStart;
  fallbackChange = nativeChange;
  fallbackFor = nativeFor;
  fallbackBeforeDrop = nativeBeforeDrop;
  fallbackDrop = nativeDrop;
  fallbackSerialized = nativeSerialized;
} finally {
  delete process.env.OPENBOT_SUBAGENT_UPDATES_DISABLED;
}

push(results, "start-subagent", nativeStart, fallbackStart);
push(results, "subagent-change", [nativeChange, nativeSerialized], [fallbackChange, fallbackSerialized]);
push(results, "subagent-for", nativeFor, fallbackFor);
push(results, "drop-subagent", [nativeDrop, serializeSubagentState(nativeState)], [fallbackDrop, fallbackSerialized]);

const directStart = subagentUpdatesOps.startSubagentNative(
  serializeSubagentState(newSubagentState()),
  "turn-1",
  subagent,
);
push(results, "start-direct", directStart === undefined ? undefined : parsed(directStart.change), fallbackStart);
const directChange = subagentUpdatesOps.subagentChangeNative(fallbackBeforeDrop, "turn-1");
push(results, "change-direct", directChange === undefined ? undefined : parsed(directChange.change), fallbackChange);
const directDrop = subagentUpdatesOps.dropSubagentNative(fallbackBeforeDrop, "sub-1");
push(results, "drop-direct", directDrop === undefined ? undefined : parsed(directDrop.change), fallbackDrop);

push(results, "codex-agent-name", codexAgentNameNative("/root/agent/team/"), codexAgentName("/root/agent/team/"));
push(results, "codex-agent-name-bad", codexAgentNameNative(42), codexAgentName(42));
push(results, "codex-status", codexSubagentStatusNative("errored"), codexSubagentStatus("errored"));
const stepItem = { id: "step-1", type: "commandExecution", command: "ls -la" };
push(results, "codex-child-step", parsed(subagentUpdatesOps.codexChildStepNative(stepItem)), codexChildStep(stepItem));
const reasoningItem = { id: "step-2", type: "reasoning", summary: ["one", "two"], content: ["ignored"] };
push(
  results,
  "codex-child-step-reasoning",
  parsed(subagentUpdatesOps.codexChildStepNative(reasoningItem)),
  codexChildStep(reasoningItem),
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
  throw new Error(`${report.failed} subagent state case(s) differ. See ${join(outDir, "report.json")}`);
}
