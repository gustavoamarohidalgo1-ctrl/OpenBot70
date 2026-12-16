import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_MEMORY_CONTEXT_BUDGET_BYTES } from "@openbot/contracts/agent-memory-context";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  isRoutineSchedule,
  WORKFLOW_BRANCHES,
  WORKFLOW_NODE_KINDS,
  WORKFLOW_PORT_TYPES,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { redactText } from "@openbot/logging";
import {
  type DeveloperInstructionOptions,
  type MemoryContext,
  type SectionTeammates,
  sameInstructionsFile,
} from "../src/backend/agent/developer-instructions";
import * as instructionUpdatesOps from "../src/backend/agent/instruction-updates-native";
import {
  longJobStartNative,
  memoryCountLineNative,
  memoryInstructionsNative,
  promptMemoryCountLineNative,
  sameInstructionsFileNative2,
  sectionTeammateInstructionsNative,
  sectionTeammateListNative,
  shortSkillDescriptionNative,
} from "../src/backend/agent/instruction-updates-native";
import { nativeDocument } from "../src/backend/native-request";
import { assertKnownValues, byWorkflow, placeholder, triggerKind } from "../src/backend/workflows/workflow-store";
import { triggerKindNative, operations as workflowStoreOps } from "../src/backend/workflows/workflow-store-native";

function toEdge(row: DynamicRecord): WorkflowEdge | null {
  const native = workflowStoreOps.toEdgeNative.document<WorkflowEdge>("object", {
    row,
    identifierLimit: INPUT_LIMITS.identifier,
    portTypes: WORKFLOW_PORT_TYPES,
    branches: WORKFLOW_BRANCHES,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function sectionTeammateList(section: SectionTeammates): string {
  const decided = instructionUpdatesOps.sectionTeammateListNative(section);
  if (decided !== undefined) return decided;
  throw new Error("Native operation is unavailable.");
}
function readJson<T>(text: unknown, valid: (value: unknown) => value is T): T | null {
  if (typeof text !== "string") return null;
  try {
    const value: unknown = JSON.parse(text);
    return valid(value) ? value : null;
  } catch {
    return null;
  }
}
function toNode(row: DynamicRecord): WorkflowNode | null {
  const scheduleValue =
    row.schedule_json === null || row.schedule_json === undefined
      ? null
      : readJson(row.schedule_json, isRoutineSchedule);
  const native = workflowStoreOps.toNodeNative.document<WorkflowNode>("object", {
    row,
    identifierLimit: INPUT_LIMITS.identifier,
    nodeKinds: WORKFLOW_NODE_KINDS,
    scheduleValid: scheduleValue !== null,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
const MAX_HOME_SKILL_DESCRIPTION = 200;
function shortSkillDescription(description: string): string {
  const native = instructionUpdatesOps.shortSkillDescriptionNative(redactText(description), MAX_HOME_SKILL_DESCRIPTION);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function longJobStart(platform: NodeJS.Platform) {
  const native = instructionUpdatesOps.longJobStartNative(platform);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function memoryInstructions(
  enabled: boolean,
  options: Pick<DeveloperInstructionOptions, "memoryReview" | "skillRevision">,
): string[] {
  const native = instructionUpdatesOps.memoryInstructionsNative({
    enabled,
    memoryReview: options.memoryReview === true,
    skillRevision: options.skillRevision === true,
  });
  const decoded = nativeDocument<string[]>("array", native);
  if (decoded !== undefined) return decoded;
  throw new Error("Native operation is unavailable.");
}
function promptMemoryCountLine(context: MemoryContext): string {
  const native = instructionUpdatesOps.promptMemoryCountLineNative({
    storedCount: context.storedCount,
    memoriesLength: context.memories.length,
    limit: context.limit,
    budgetBytes: AGENT_MEMORY_CONTEXT_BUDGET_BYTES,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function memoryCountLine(context: MemoryContext): string {
  const native = instructionUpdatesOps.memoryCountLineNative({
    storedCount: context.storedCount,
    memoriesLength: context.memories.length,
    limit: context.limit,
  });
  if (native !== undefined) return native;
  return `You have ${context.storedCount} saved memories; ${context.storedCount - context.memories.length} additional entries are available through search. The storage limit is ${context.limit}. The essential-memory prompt has a separate ${AGENT_MEMORY_CONTEXT_BUDGET_BYTES}-byte limit.`;
}
const SECTION_TEAMMATE_RULE =
  "For work you cannot finish alone, send it to a suitable section teammate first. Go outside the section only when no section teammate fits, more expertise is needed, or the user names another agent. Named recipients and replies take priority.";
function sectionTeammateInstructions(section: SectionTeammates): string[] {
  const native = instructionUpdatesOps.sectionTeammateInstructionsNative(section, SECTION_TEAMMATE_RULE);
  const decoded = nativeDocument<string[]>("array", native);
  if (decoded !== undefined) return decoded;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "store-instructions-native-e2e");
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

const rows = [
  { workflow_id: "wf-1", id: "r1" },
  { workflow_id: "wf-2", id: "r2" },
  { workflow_id: "wf-1", id: "r3" },
];
push(results, "by-workflow", parsed(workflowStoreOps.byWorkflowNative(rows)), Object.fromEntries(byWorkflow(rows)));

const nodeRow = {
  node_id: "node-1",
  kind: "agent",
  x: 10,
  y: 20,
  width: 200,
  height: null,
  font: null,
  locked: 1,
  fields_json: JSON.stringify({ task: "do it" }),
  schedule_json: null,
};
push(
  results,
  "placeholder",
  parsed(workflowStoreOps.placeholderNative(nodeRow, INPUT_LIMITS.identifier)),
  placeholder(nodeRow),
);
push(
  results,
  "to-node",
  parsed(
    workflowStoreOps.toNodeNative({
      row: nodeRow,
      identifierLimit: INPUT_LIMITS.identifier,
      nodeKinds: WORKFLOW_NODE_KINDS,
      scheduleValid: false,
    }),
  ),
  toNode(nodeRow),
);
const edgeRow = { edge_id: "e1", from_node_id: "node-1", to_node_id: "node-2", port_type: "text", branch: null };
push(
  results,
  "to-edge",
  parsed(
    workflowStoreOps.toEdgeNative({
      row: edgeRow,
      identifierLimit: INPUT_LIMITS.identifier,
      portTypes: WORKFLOW_PORT_TYPES,
      branches: WORKFLOW_BRANCHES,
    }),
  ),
  toEdge(edgeRow),
);

const triggerNode: WorkflowNode = { id: "t1", kind: "trigger", at: { x: 0, y: 0 }, fields: { trigger: "schedule" } };
push(
  results,
  "trigger-kind",
  triggerKindNative(triggerNode, ["manual", "schedule", "webhook"]),
  triggerKind(triggerNode),
);

const savedNodes: WorkflowNode[] = [{ id: "n1", kind: "agent", at: { x: 0, y: 0 }, fields: { mystery: "old" } }];
const graphWithUnknown: WorkflowGraph = {
  nodes: [{ id: "n1", kind: "agent", at: { x: 0, y: 0 }, fields: { mystery: "old" } }],
  edges: [],
  strokes: [],
};
let knownThrew = false;
try {
  assertKnownValues(graphWithUnknown, () => savedNodes);
} catch {
  knownThrew = true;
}
push(
  results,
  "assert-known-changed",
  workflowStoreOps.assertKnownChangedNative({
    unknowns: [{ nodeId: "n1", nodeKind: "agent", name: "mystery", value: "old" }],
    saved: savedNodes,
  }),
  knownThrew,
);

push(
  results,
  "same-instructions-file",
  sameInstructionsFileNative2(
    { fileName: "AGENTS.md", text: "hi", truncated: false },
    { fileName: "AGENTS.md", text: "hi", truncated: false },
  ),
  sameInstructionsFile(
    { fileName: "AGENTS.md", text: "hi", truncated: false },
    { fileName: "AGENTS.md", text: "hi", truncated: false },
  ),
);

const section: SectionTeammates = { name: "Research", members: [{ id: "agent-a", name: "Ada", title: "Engineer" }] };
push(results, "section-teammate-list", sectionTeammateListNative(section), sectionTeammateList(section));
const ruleText =
  sectionTeammateInstructions(section)[0]?.slice("You and these agents share a sidebar section. ".length) ?? "";
push(
  results,
  "section-teammate-instructions",
  parsed(sectionTeammateInstructionsNative(section, ruleText)),
  sectionTeammateInstructions(section),
);

const context: MemoryContext = { storedCount: 12, memories: [], limit: 100 };
push(
  results,
  "memory-count-line",
  memoryCountLineNative({ storedCount: 12, memoriesLength: 0, limit: 100 }),
  memoryCountLine(context),
);
push(
  results,
  "prompt-memory-count-line",
  promptMemoryCountLineNative({ storedCount: 12, memoriesLength: 0, limit: 100, budgetBytes: 8192 }),
  promptMemoryCountLine(context),
);
push(
  results,
  "memory-instructions-disabled",
  parsed(memoryInstructionsNative({ enabled: false, memoryReview: false, skillRevision: false })),
  memoryInstructions(false, {}),
);
push(
  results,
  "memory-instructions-enabled",
  parsed(memoryInstructionsNative({ enabled: true, memoryReview: true, skillRevision: true })),
  memoryInstructions(true, { memoryReview: true, skillRevision: true }),
);
push(results, "long-job-start", longJobStartNative("darwin"), longJobStart("darwin"));
push(
  results,
  "short-skill-description",
  shortSkillDescriptionNative(redactText("  hello   world  "), 200),
  shortSkillDescription("  hello   world  "),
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
  throw new Error(`${report.failed} store/instructions case(s) differ. See ${join(outDir, "report.json")}`);
}
