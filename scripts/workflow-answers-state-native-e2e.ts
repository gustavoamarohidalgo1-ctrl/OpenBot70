import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  WorkflowEdge,
  WorkflowFields,
  WorkflowGraph,
  WorkflowNode,
  WorkflowStepSource,
} from "@openbot/contracts/ipc";
import { workflowLoopEdges } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { redactText } from "@openbot/logging";
import { Effect } from "effect";
import { stringArray } from "../src/backend/native-guards";
import type { NativeRecord } from "../src/backend/native-protocol";
import { nativeAdapter, nativeDocument } from "../src/backend/native-request";

type AnswerPayload = NativeRecord<
  "AnswerChangedPayloadTypeScriptPayload",
  [StoredWorkflowStep, WorkflowFields, WorkflowEdge, WorkflowStepSource]
>;

import { resolve } from "node:path";
import { createAsciiRequest } from "../src/backend/native-ascii-request";

const { answerChangedPayloadAllNative } = createAsciiRequest("openbot_answer_changed_payload", () =>
  resolve(import.meta.dirname, "../native/target/release"),
).operations("workflows/answer-changed-payload");

import * as workflowNative from "../src/backend/workflows/workflow-actions-native";
import { runtimeFields } from "../src/backend/workflows/workflow-graph";
import { workflowProjection } from "../src/backend/workflows/workflow-native";
import type { StoredWorkflowStep } from "../src/backend/workflows/workflow-run-store";
import { currentAnswersNative } from "../src/backend/workflows/workflow-walk-native";
import { operations as nativeText } from "../src/backend/workflows/workflow-walk-text-native";

const RESOLVED_SETTINGS = new Set(["provider", "model", "effort", "aspect", "background", "resolution", "duration"]);
function answerChangedPayload(
  step: StoredWorkflowStep,
  basis: { kind: string; graph?: WorkflowGraph },
  current: WorkflowGraph,
) {
  const now = current.nodes.find((node) => node.id === step.nodeId);
  const before = basis.kind === "run" ? basis.graph?.nodes.find((node) => node.id === step.nodeId) : undefined;
  const keys =
    basis.kind !== "alone" &&
    process.env.OPENBOT_WORKFLOW_WALK_TEXT_DISABLED !== "1" &&
    !process.env.OPENBOT_WORKFLOW_WALK_TEXT_PATH
      ? workflowProjection("answerInputs", {
          nodeId: step.nodeId,
          basisEdges: basis.graph?.edges ?? [],
          currentEdges: current.edges,
        })
      : undefined;
  const projected =
    keys && typeof keys.basis === "string" && typeof keys.current === "string"
      ? { basis: keys.basis, current: keys.current }
      : undefined;
  const built = nativeText.answerChangedPayloadBuildNative({
    step,
    basisKind: basis.kind,
    basisGraph: basis.kind === "alone" ? null : (basis.graph ?? null),
    current,
    nowFields: now ? runtimeFields(now) : null,
    beforeFields: before ? runtimeFields(before) : null,
    projectedBasis: projected?.basis ?? null,
    projectedCurrent: projected?.current ?? null,
    resolvedSettings: [...RESOLVED_SETTINGS],
  });
  const payload = nativeDocument<AnswerPayload>("json", built);
  if (payload === undefined) throw new Error("Native operation is unavailable.");
  if (projected) return payload;
  const native = nativeText.answerChangedPayloadNative(payload) ?? answerChangedPayloadAllNative(payload);
  return native ? JSON.parse(JSON.stringify(native)) : payload;
}
function answerChanged(
  step: StoredWorkflowStep,
  basis: { kind: string; graph?: WorkflowGraph },
  current: WorkflowGraph,
): boolean {
  const native = workflowNative.answerChangedNative(answerChangedPayload(step, basis, current));
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function textEdges(kinds: ReadonlyMap<string, WorkflowNode["kind"]>, edges: readonly WorkflowEdge[]) {
  const native = workflowNative.textEdgesNative.document<WorkflowEdge[]>(
    "array",
    [...kinds].map(([id, kind]) => ({ id, kind })),
    edges,
  );
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function edgeFileNative(node: unknown, latest: ReadonlyMap<string, StoredWorkflowStep>): string | undefined {
  return callNative.select("text", { op: "edgeFile", node, latest: latestList(latest) });
}
function edgeFile(node: WorkflowNode | undefined, latest: ReadonlyMap<string, StoredWorkflowStep>) {
  const native = nativeDocument("array", edgeFileNative(node ?? null, latest));
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
interface Reasons {
  before: ReadonlyMap<string, readonly WorkflowEdge[]>;
  loops: ReadonlySet<string>;
  latest: ReadonlyMap<string, StoredWorkflowStep>;
}
function latestList(latest: ReadonlyMap<string, StoredWorkflowStep>) {
  return [...latest].map(([nodeId, step]) => ({
    nodeId,
    id: step.id,
    status: step.status,
    kind: step.kind,
    branch: step.branch ?? null,
    output: step.output ?? null,
    errorClean: redactText(step.error?.trim() ?? ""),
  }));
}
function edgeInputsNative(fields: {
  readonly join: boolean;
  readonly edges: readonly unknown[];
  readonly allEdges: readonly unknown[];
  readonly loops: readonly string[];
  readonly latest: ReadonlyMap<string, StoredWorkflowStep>;
}): string[] | undefined {
  return parseStringArray(
    stringValue({
      op: "edgeInputs",
      join: fields.join,
      edges: [...fields.edges],
      allEdges: [...fields.allEdges],
      loops: [...fields.loops],
      latest: latestList(fields.latest),
    }),
  );
}
function missingAnswerNative(fields: {
  readonly source: StoredWorkflowStep;
  readonly edges: readonly unknown[];
  readonly loops: readonly string[];
  readonly latest: ReadonlyMap<string, StoredWorkflowStep>;
}): string | null | undefined {
  return callNative.select("textOrNull", {
    op: "missingAnswer",
    sourceId: fields.source.id,
    sourceNodeId: fields.source.nodeId,
    sourceStatus: fields.source.status,
    sourceKind: fields.source.kind,
    sourceBranch: fields.source.branch ?? null,
    sourceOutput: fields.source.output ?? null,
    sourceErrorClean: redactText(fields.source.error?.trim() ?? ""),
    edges: [...fields.edges],
    loops: [...fields.loops],
    latest: latestList(fields.latest),
  });
}
function edgeInputs(join: boolean, edges: readonly WorkflowEdge[], reasons: Reasons) {
  const native = edgeInputsNative({
    join,
    edges,
    allEdges: [...reasons.before.values()].flat(),
    loops: [...reasons.loops],
    latest: reasons.latest,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function missingAnswer(source: StoredWorkflowStep, reasons: Reasons, _seen?: Set<string>) {
  const native = missingAnswerNative({
    source,
    edges: [...reasons.before.values()].flat(),
    loops: [...reasons.loops],
    latest: reasons.latest,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function edgesBy(edges: readonly WorkflowEdge[], end: "from" | "to") {
  const native = workflowNative.edgesByNative(edges, end);
  if (native) {
    try {
      const parsed: Record<string, WorkflowEdge[]> = JSON.parse(native);
      if (isDynamicRecord(parsed)) return new Map(Object.entries(parsed));
    } catch {}
  }
  throw new Error("Native operation is unavailable.");
}
const callNative = nativeAdapter("workflows/workflow-actions");
function stringValue(request: unknown): string | undefined {
  return callNative.select("text", request);
}
function parseStringArray(text: string | undefined): string[] | undefined {
  return stringArray(nativeDocument("array", text));
}
function reachNative(origin: string, edges: readonly unknown[]): string[] | undefined {
  return parseStringArray(stringValue({ op: "reach", origin, edges: [...edges] }));
}
function reach(origin: string, next: ReadonlyMap<string, readonly WorkflowEdge[]>) {
  const native = reachNative(origin, [...next.values()].flat());
  if (native !== undefined) return new Set(native);
  throw new Error("Native operation is unavailable.");
}

const currentAnswers = (...args: Parameters<typeof currentAnswersNative>) =>
  Effect.runSync(currentAnswersNative(...args));

const outDir = join(import.meta.dir, "..", ".openbot-build", "workflow-answers-state-native-e2e");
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

const graph: WorkflowGraph = {
  nodes: [
    { id: "trig", kind: "trigger", at: { x: 0, y: 0 }, fields: { trigger: "manual" } },
    { id: "a", kind: "agent", at: { x: 1, y: 0 }, fields: { task: "new task" } },
    { id: "b", kind: "agent", at: { x: 2, y: 0 }, fields: { task: "b task" } },
    { id: "c", kind: "agent", at: { x: 3, y: 0 }, fields: { task: "c task" } },
    { id: "pic", kind: "image", at: { x: 4, y: 0 }, fields: { model: "img-1" } },
  ],
  edges: [
    { id: "e1", from: "trig", to: "a", type: "text" },
    { id: "e2", from: "a", to: "b", type: "text" },
    { id: "e3", from: "b", to: "c", type: "text" },
    { id: "e4", from: "c", to: "a", type: "text" },
    { id: "e5", from: "pic", to: "b", type: "image" },
  ],
  strokes: [],
};
const earlierGraph: WorkflowGraph = {
  ...graph,
  nodes: graph.nodes.map((node) => (node.id === "a" ? { ...node, fields: { task: "old task" } } : node)),
};

function step(partial: Partial<StoredWorkflowStep> & { nodeId: string }): StoredWorkflowStep {
  return {
    id: `step-${partial.nodeId}`,
    workflowId: "wf-1",
    runId: null,
    attempt: 1,
    agentId: null,
    status: "done",
    output: null,
    branch: null,
    error: null,
    startedAt: null,
    endedAt: null,
    kind: "agent",
    input: "",
    settings: {},
    sources: [],
    deliveryId: null,
    turnId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    sequence: 1,
    ...partial,
  };
}

const stepsById = new Map<string, StoredWorkflowStep>();
const answered = new Map<string, StoredWorkflowStep>();
function addStep(partial: Partial<StoredWorkflowStep> & { nodeId: string }): StoredWorkflowStep {
  const built = step(partial);
  answered.set(built.nodeId, built);
  stepsById.set(built.id, built);
  return built;
}
addStep({
  nodeId: "trig",
  kind: "trigger",
  settings: null,
  sources: [],
  output: "go",
});
const stepA = addStep({
  nodeId: "a",
  settings: { task: "new task" },
  sources: [{ from: "trig", type: "text", stepId: "step-trig", attachmentId: null }],
  output: "A",
});
addStep({
  nodeId: "b",
  settings: { task: "b task" },
  sources: [{ from: "a", type: "text", stepId: "step-a", attachmentId: null }],
  output: "B",
});
addStep({
  nodeId: "c",
  settings: { task: "c task" },
  sources: [{ from: "b", type: "text", stepId: "step-b", attachmentId: null }],
  output: "C",
});
addStep({ nodeId: "pic", kind: "image", settings: {}, sources: [], output: "att-pic" });
stepsById.set("step-a-old", step({ nodeId: "a", id: "step-a-old", output: "A-old" }));

const loops = workflowLoopEdges(graph.nodes, graph.edges);
const basisOf = (candidate: StoredWorkflowStep) => {
  if (candidate.nodeId === "a") return { kind: "run" as const, graph: earlierGraph };
  if (candidate.nodeId === "b") return { kind: "alone" as const };
  return undefined;
};
const readStep = (stepId: string) => stepsById.get(stepId);

const results: CaseResult[] = [];

// Native-enabled results (library loaded before disabling below).
const nativeKept = currentAnswers(graph, answered, basisOf, readStep);
const nativeAnswerChanged = answerChanged(stepA, { kind: "run", graph: earlierGraph }, graph);
const before = new Map<string, WorkflowEdge[]>();
for (const edge of graph.edges) {
  const list = before.get(edge.to);
  if (list) list.push(edge);
  else before.set(edge.to, [edge]);
}
const kinds = new Map(graph.nodes.map((node) => [node.id, node.kind]));
const nativeTextEdges = textEdges(kinds, graph.edges);
const picNode = graph.nodes.find((node) => node.id === "pic");
const nativeEdgeFile = edgeFile(picNode, answered);
const failedStep = step({ nodeId: "c", status: "failed", error: "boom" });
const nativeMissing = missingAnswer(failedStep, { before, loops, latest: answered }, new Set());
const nativeEdgeInputs = edgeInputs(
  true,
  graph.edges.filter((edge) => edge.to === "b"),
  {
    before,
    loops,
    latest: answered,
  },
);
const nativeReach = reach("a", edgesBy(graph.edges, "from"));
const nativeEdgesBy = edgesBy(graph.edges, "to");

process.env.OPENBOT_WORKFLOW_ACTIONS_DISABLED = "1";
const expectedKept = currentAnswers(graph, answered, basisOf, readStep);
const expectedAnswerChanged = answerChanged(stepA, { kind: "run", graph: earlierGraph }, graph);
const expectedTextEdges = textEdges(kinds, graph.edges);
const expectedEdgeFile = edgeFile(picNode, answered);
const expectedMissing = missingAnswer(failedStep, { before, loops, latest: answered }, new Set());
const expectedEdgeInputs = edgeInputs(
  true,
  graph.edges.filter((edge) => edge.to === "b"),
  {
    before,
    loops,
    latest: answered,
  },
);
const expectedReach = reach("a", edgesBy(graph.edges, "from"));
const expectedEdgesBy = edgesBy(graph.edges, "to");
delete process.env.OPENBOT_WORKFLOW_ACTIONS_DISABLED;

push(results, "current-answers", [...nativeKept.keys()], [...expectedKept.keys()]);
push(results, "answer-changed", nativeAnswerChanged, expectedAnswerChanged);
push(
  results,
  "text-edges",
  nativeTextEdges.map((edge) => edge.id),
  expectedTextEdges.map((edge) => edge.id),
);
push(results, "edge-file", nativeEdgeFile, expectedEdgeFile);
push(results, "missing-answer", nativeMissing, expectedMissing);
push(results, "edge-inputs", nativeEdgeInputs, expectedEdgeInputs);
push(results, "reach", [...nativeReach].sort(), [...expectedReach].sort());
push(results, "edges-by-keys", [...nativeEdgesBy.keys()].sort(), [...expectedEdgesBy.keys()].sort());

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
  throw new Error(`${report.failed} workflow answers state case(s) differ. See ${join(outDir, "report.json")}`);
}
