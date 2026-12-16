import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { WorkflowGraph } from "@openbot/contracts/ipc";
import { type WorkflowMediaModel, type WorkflowMediaSpecs, workflowLoopEdges } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { type NativeRecord, nativeAdapter, nativeDocument } from "../src/backend/native-request";
import {
  agentFileInputsNative,
  endedWithoutAnswerNative,
  mediaInputsNative,
  soloInputsNative,
  stepRecordNative,
  usedMediaSettingsNative,
} from "../src/backend/workflows/workflow-actions-native";
import { runtimeFields } from "../src/backend/workflows/workflow-graph";
import type { StoredWorkflowStep } from "../src/backend/workflows/workflow-run-store";
import { endedWithoutAnswer } from "../src/backend/workflows/workflow-walk";

function graphOrder(
  nodes: readonly { id: string }[],
  forward: readonly { from: string; to: string }[],
  scope: ReadonlySet<string>,
) {
  const native = graphOrderNative({ nodeIds: nodes.map((node) => node.id), forward, scope: [...scope] });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

import { stringArray } from "../src/backend/native-guards";
import {
  agentFileInputsNative as agentFileInputsWalkNative,
  mediaInputsNative as mediaInputsWalkNative,
  soloInputsNative as soloInputsWalkNative,
  stepRecordNative as stepRecordWalkNative,
  usedMediaSettingsNative as usedMediaSettingsWalkNative,
} from "../src/backend/workflows/workflow-walk-native";

const callNative = nativeAdapter("workflows/workflow-actions", () =>
  resolve(import.meta.dirname, "../native/target/release"),
);

function parseStringArray(text: string | undefined): string[] | undefined {
  return stringArray(nativeDocument("array", text));
}
function stringValue(request: unknown): string | undefined {
  return callNative.select("text", request);
}

function graphOrderNative(fields: NativeRecord<"GraphOrderInput">): string[] | undefined {
  return parseStringArray(
    stringValue({
      op: "graphOrder",
      nodeIds: [...fields.nodeIds],
      forward: [...fields.forward],
      scope: [...fields.scope],
    }),
  );
}

const agentFileInputs = (...args: Parameters<typeof agentFileInputsWalkNative>) =>
  Effect.runSync(agentFileInputsWalkNative(...args));
const mediaInputs = (...args: Parameters<typeof mediaInputsWalkNative>) =>
  Effect.runSync(mediaInputsWalkNative(...args));
const soloInputs = (...args: Parameters<typeof soloInputsWalkNative>) => Effect.runSync(soloInputsWalkNative(...args));
const stepRecord = (...args: Parameters<typeof stepRecordWalkNative>) => Effect.runSync(stepRecordWalkNative(...args));
const usedMediaSettings = (...args: Parameters<typeof usedMediaSettingsWalkNative>) =>
  Effect.runSync(usedMediaSettingsWalkNative(...args));

const outDir = join(import.meta.dir, "..", ".openbot-build", "workflow-walk-native-e2e");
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
  results.push({ name, pass: native !== undefined && same(native, expected), nativeUsed: native !== undefined });
}

const graph: WorkflowGraph = {
  nodes: [
    { id: "trig", kind: "trigger", at: { x: 0, y: 0 }, fields: { trigger: "manual" } },
    { id: "ask", kind: "agent", at: { x: 1, y: 0 }, fields: { task: "ask" } },
    { id: "pic", kind: "image", at: { x: 2, y: 0 }, fields: { model: "img-1" } },
    { id: "file1", kind: "asset", at: { x: 3, y: 0 }, fields: { fileId: "att-asset" } },
    { id: "gate", kind: "condition", at: { x: 4, y: 0 }, fields: { condition: "x" } },
    { id: "done1", kind: "agent", at: { x: 5, y: 0 }, fields: { task: "finish" } },
  ],
  edges: [
    { id: "e1", from: "trig", to: "ask", type: "text" },
    { id: "e2", from: "ask", to: "pic", type: "text" },
    { id: "e3", from: "pic", to: "done1", type: "image" },
    { id: "e4", from: "file1", to: "done1", type: "file" },
    { id: "e5", from: "ask", to: "gate", type: "text" },
    { id: "e6", from: "gate", to: "done1", type: "text" },
    { id: "e7", from: "done1", to: "ask", type: "text" },
  ],
  strokes: [],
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

const latest = new Map<string, StoredWorkflowStep>([
  ["trig", step({ nodeId: "trig", kind: "trigger", output: "go" })],
  ["ask", step({ nodeId: "ask", output: "the answer" })],
  ["pic", step({ nodeId: "pic", kind: "image", output: "att-pic" })],
  ["gate", step({ nodeId: "gate", kind: "condition", status: "skipped" })],
]);
const latestFailed = new Map(latest);
latestFailed.set("gate", step({ nodeId: "gate", kind: "condition", status: "failed", error: "boom happened" }));

const loops = [...workflowLoopEdges(graph.nodes, graph.edges)];
const results: CaseResult[] = [];

push(
  results,
  "solo-inputs",
  soloInputsNative({ graph, nodeId: "pic", loops, latest }),
  soloInputs(graph, "pic", latest),
);
push(
  results,
  "ended-without",
  endedWithoutAnswerNative({ graph, nodeId: "gate", loops, latest: latestFailed }),
  endedWithoutAnswer(graph, "gate", latestFailed),
);
const mediaNative = mediaInputsNative({ graph, nodeId: "done1", latest });
push(
  results,
  "media-inputs",
  mediaNative === undefined ? undefined : JSON.parse(mediaNative),
  mediaInputs(graph, "done1", latest),
);
push(
  results,
  "agent-file-inputs",
  agentFileInputsNative({ graph, nodeId: "done1", latest }),
  agentFileInputs(graph, "done1", latest),
);
const doneNode = graph.nodes.find((node) => node.id === "done1");
if (doneNode) {
  const recNative = stepRecordNative({ graph, node: doneNode, settings: runtimeFields(doneNode), latest });
  push(
    results,
    "step-record",
    recNative === undefined ? undefined : JSON.parse(recNative),
    stepRecord(graph, doneNode, latest),
  );
}
const specs: WorkflowMediaSpecs = {
  aspect: "1:1",
  duration: 5,
  resolution: "1024",
  transparent: true,
  size: null,
  options: [],
};
const model: WorkflowMediaModel = {
  id: "img-1",
  provider: "openbot",
  name: "Test Image",
  maker: "test",
  subscription: "free",
  kinds: ["image"],
  voices: false,
  transparent: true,
};
const usedNative = usedMediaSettingsNative({ kind: "image", model, specs });
push(
  results,
  "used-media-settings",
  usedNative === undefined ? undefined : JSON.parse(usedNative),
  usedMediaSettings("image", model, specs),
);

const scopeIds = ["trig", "ask", "pic", "file1", "gate", "done1"];
push(
  results,
  "graph-order",
  graphOrderNative({
    nodeIds: graph.nodes.map((node) => node.id),
    forward: graph.edges,
    scope: scopeIds,
  }),
  graphOrder(graph.nodes, graph.edges, new Set(scopeIds)),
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
  throw new Error(`${report.failed} workflow walk case(s) differ. See ${join(outDir, "report.json")}`);
}
