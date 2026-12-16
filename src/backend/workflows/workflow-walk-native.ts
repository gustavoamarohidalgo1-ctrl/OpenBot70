import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import * as n0 from "@openbot/contracts/ipc";
import { redactText } from "@openbot/logging";
import { Effect } from "effect";
import { nativeTranslation } from "../native-translation";
import type { StoredWorkflowRun, StoredWorkflowStep, WorkflowRunStore } from "./workflow-run-store";
import type {
  AnswerBasis,
  MediaImageRole,
  MediaInput,
  MediaPictureRole,
  RunStart,
  StepRecord,
  WalkAction,
} from "./workflow-walk";

const { resolveBinary: resolveWorkflowWalkBinary, callNativeOnly } = nativeTranslation(
  "workflows",
  "workflow walk",
  "runs the walk",
  "workflow walk",
  "workflow-walk",
);

export { resolveWorkflowWalkBinary };

function decodeNative<T>(value: unknown): T {
  return JSON.parse(JSON.stringify(value));
}
const withErrorClean = (step: StoredWorkflowStep) => ({
  ...step,
  errorClean: redactText(step.error?.trim() ?? ""),
});
const latestList = (latest: ReadonlyMap<string, StoredWorkflowStep>) => Array.from(latest.values(), withErrorClean);

type PlannedStep = { nodeId: string; requestId: string } & (
  | { status: "skipped" }
  | { status: "running"; inputs: string[]; sources: n0.WorkflowStepSource[] }
);

type RunPlan = { actions: PlannedStep[] } | { status: n0.WorkflowRunStatus; stepKinds: n0.WorkflowNodeKind[] };

export const planRunNative = (
  run: Pick<StoredWorkflowRun, "id" | "graph" | "triggerNodeId" | "fromNodeId" | "status">,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
) =>
  callNativeOnly(
    "planRun",
    () => ({
      runId: run.id,
      graph: run.graph,
      start: { triggerNodeId: run.triggerNodeId, fromNodeId: run.fromNodeId },
      status: run.status,
      latest: Array.from(latest.values(), ({ id, nodeId, kind, status, sequence, attempt, output, branch, error }) => ({
        id,
        nodeId,
        kind,
        status,
        sequence,
        attempt,
        output,
        branch,
        errorClean: redactText(error?.trim() ?? ""),
      })),
    }),
    (value) => decodeNative<RunPlan>(value),
  );

export const endedWithoutAnswersNative = (graph: n0.WorkflowGraph, latest: ReadonlyMap<string, StoredWorkflowStep>) =>
  callNativeOnly(
    "endedWithoutAnswers",
    () => ({
      graph,
      latest: Array.from(latest.values(), ({ id, nodeId, kind, status }) => ({ id, nodeId, kind, status })),
    }),
    (value) => new Set<string>(decodeNative<string[]>(value)),
  );

export const nextActionsNative = Effect.fn("workflowWalk.nextActions")(function* (
  graph: n0.WorkflowGraph,
  scope: ReadonlySet<string>,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
) {
  return yield* callNativeOnly(
    "nextActions",
    () => ({ graph, scope: [...scope], latest: latestList(latest) }),
    (value) => decodeNative<WalkAction[]>(value),
  );
});
export const runScopeNative = Effect.fn("workflowWalk.runScope")(function* (
  graph: n0.WorkflowGraph,
  start: RunStart,
  answered: ReadonlySet<string>,
) {
  return yield* callNativeOnly(
    "runScope",
    () => ({ graph, start, answered: [...answered] }),
    (value) => {
      const { nodes, reused } = decodeNative<{ nodes: string[]; reused: string[] }>(value);
      return { nodes: new Set(nodes), reused: new Set(reused) };
    },
  );
});
function readOlderSteps(steps: StoredWorkflowStep[], read: (id: string) => StoredWorkflowStep | null | undefined) {
  const older: Record<string, StoredWorkflowStep | null> = {};
  for (const step of steps) {
    for (const { stepId } of step.sources ?? []) {
      if (stepId && !(stepId in older)) older[stepId] = read(stepId) ?? null;
    }
  }
  return older;
}

export const prepareRunNative = (
  graph: n0.WorkflowGraph,
  start: RunStart,
  earlier: ReadonlyMap<string, StoredWorkflowStep>,
  runs: Pick<WorkflowRunStore, "run" | "steps" | "step">,
) =>
  callNativeOnly(
    "prepareRun",
    () => {
      const answered = start.fromNodeId === null ? [] : latestList(earlier);
      const history = [...new Set(answered.map((step) => step.runId))].flatMap((id) => {
        const run = id === null ? null : runs.run(id);
        if (!run) return [];
        const attempts = runs.steps(run.id).map(({ nodeId, attempt, status }) => ({ nodeId, attempt, status }));
        return [{ id, graph: run.graph, attempts }];
      });
      const olderSteps = readOlderSteps(answered, (id) => runs.step(id));
      return { graph, start, answered, olderSteps, history, fieldNames: n0.WORKFLOW_RUNTIME_FIELDS };
    },
    (value) => {
      const { unsupported, reused } = decodeNative<{ unsupported: boolean; reused: string[] }>(value);
      return { unsupported, reused: new Set<string>(reused) };
    },
  );

export const prepareStepNative = (
  graph: n0.WorkflowGraph,
  node: n0.WorkflowNode,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
  settled: ReadonlyMap<string, StoredWorkflowStep> | null,
) =>
  callNativeOnly(
    "prepareStep",
    () => ({
      graph,
      node,
      latest: latestList(latest),
      retry: settled === null,
      settled: settled ? Object.fromEntries([...settled].map(([id, step]) => [id, step.status])) : {},
      answerSources: settled ? n0.workflowAnswerSources(graph, node.id).map(({ node }) => node.id) : [],
    }),
    (value) => decodeNative<{ inputs: string[] | null; sources: n0.WorkflowStepSource[] } | null>(value),
  );

export const currentAnswersNative = Effect.fn("workflowWalk.currentAnswers")(function* (
  graph: n0.WorkflowGraph,
  answered: ReadonlyMap<string, StoredWorkflowStep>,
  basisOf: (step: StoredWorkflowStep) => AnswerBasis | undefined,
  readStep: (stepId: string) => StoredWorkflowStep | undefined,
) {
  return yield* callNativeOnly(
    "currentAnswers",
    () => {
      const answeredList = latestList(answered);
      const bases = answeredList.flatMap((step) => {
        const basis = basisOf(step);
        if (!basis) return [];
        return [{ stepId: step.id, kind: basis.kind, graph: basis.kind === "alone" ? null : basis.graph }];
      });
      const olderSteps = readOlderSteps(answeredList, readStep);
      return { graph, answered: answeredList, bases, olderSteps, fieldNames: n0.WORKFLOW_RUNTIME_FIELDS };
    },
    (value) => {
      const keptSet = new Set(decodeNative<string[]>(value));
      return new Map([...answered].filter(([id]) => keptSet.has(id)));
    },
  );
});
export const soloInputsNative = Effect.fn("workflowWalk.soloInputs")(function* (
  graph: n0.WorkflowGraph,
  nodeId: string,
  answered: ReadonlyMap<string, StoredWorkflowStep>,
) {
  return yield* callNativeOnly(
    "soloInputs",
    () => ({ graph, nodeId, answered: latestList(answered) }),
    (value) => decodeNative<string[]>(value),
  );
});
export const walksAlikeNative = (left: n0.WorkflowGraph, right: n0.WorkflowGraph, fromNodeId: string) =>
  callNativeOnly("walksAlike", { left, right, fromNodeId, answerField: n0.WORKFLOW_ANSWER_FIELD }, (value) =>
    decodeNative<boolean>(value),
  );
export const unsupportedNodeNative = (node: n0.WorkflowNode) =>
  callNativeOnly("unsupportedNode", { node }, (value) => decodeNative<boolean>(value));
export const mediaInputsNative = (
  graph: n0.WorkflowGraph,
  nodeId: string,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
) =>
  callNativeOnly("mediaInputs", { graph, nodeId, latest: latestList(latest) }, (value) =>
    decodeNative<MediaInput[]>(value),
  );
export const agentFileInputsNative = (
  graph: n0.WorkflowGraph,
  nodeId: string,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
) =>
  callNativeOnly("agentFileInputs", { graph, nodeId, latest: latestList(latest) }, (value) =>
    decodeNative<string[]>(value),
  );
export const stepRecordNative = (
  graph: n0.WorkflowGraph,
  node: n0.WorkflowNode,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
) =>
  callNativeOnly(
    "stepRecord",
    { graph, node, latest: latestList(latest), fieldNames: n0.WORKFLOW_RUNTIME_FIELDS },
    (value) => decodeNative<StepRecord>(value),
  );
export const usedMediaSettingsNative = (
  kind: n0.WorkflowMediaKind,
  model: n0.WorkflowMediaModel,
  specs: n0.WorkflowMediaSpecs,
) => callNativeOnly("usedMediaSettings", { kind, model, specs }, (value) => decodeNative<n0.WorkflowFields>(value));
export const mediaImagesNative = (
  fields: n0.WorkflowFields,
  kind: n0.WorkflowMediaKind,
  inputs: readonly MediaInput[],
) =>
  callNativeOnly("mediaImages", { fields, kind, inputs }, (value) =>
    decodeNative<Array<{ role: MediaImageRole; attachmentId: string }>>(value),
  );
export const mediaVoiceNative = (fields: n0.WorkflowFields, kind: n0.WorkflowMediaKind, model: n0.WorkflowMediaModel) =>
  callNativeOnly(
    "mediaVoice",
    { fields, kind, model, voiceIds: n0.WORKFLOW_VIDEO_VOICES.map((voice) => voice.id) },
    (value) => decodeNative<string | null>(value),
  );
export const mediaAccountNative = (fields: n0.WorkflowFields) =>
  callNativeOnly("mediaAccount", { fields, defaultAccountId: n0.DEFAULT_PROVIDER_ACCOUNT_ID }, (value) =>
    decodeNative<string | null>(value),
  );
export const endedWithoutAnswerNative = (
  graph: n0.WorkflowGraph,
  nodeId: string,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
) =>
  callNativeOnly("endedWithoutAnswer", { graph, nodeId, latest: latestList(latest) }, (value) =>
    decodeNative<boolean>(value),
  );
export const inputTextNative = (inputs: readonly string[]) =>
  callNativeOnly("inputText", { inputs: [...inputs], limit: INPUT_LIMITS.workflowStepInput }, (value) =>
    decodeNative<string>(value),
  );
export const agentStepTextNative = (workflowTitle: string, task: string, input: string) =>
  callNativeOnly("agentStepText", { workflowTitle, task, input }, (value) => decodeNative<string>(value));
export const agentHandoffTextNative = (text: string, files: number) =>
  callNativeOnly("agentHandoffText", { text, files }, (value) => decodeNative<string>(value));
export const modelStepPromptNative = (system: string, prompt: string, input: string) =>
  callNativeOnly("modelStepPrompt", { system, prompt, input }, (value) => decodeNative<string>(value));
export const mediaStepPromptNative = (
  fields: n0.WorkflowFields,
  kind: n0.WorkflowMediaKind,
  input: string,
  specs: n0.WorkflowMediaSpecs,
  provider: n0.WorkflowMediaProvider,
) =>
  callNativeOnly("mediaStepPrompt", { fields, kind, input, specs, provider }, (value) => decodeNative<string>(value));
export const conditionPromptNative = (rule: string, input: string) =>
  callNativeOnly("conditionPrompt", { rule, input }, (value) => decodeNative<string>(value));
export const feedsWorkingStepNative = (graph: n0.WorkflowGraph, nodeId: string) =>
  callNativeOnly("feedsWorkingStep", { graph, nodeId }, (value) => decodeNative<boolean>(value));
export const mediaInputTextNative = (
  provider: n0.WorkflowMediaProvider,
  kind: n0.WorkflowMediaKind,
  images: readonly { role: MediaPictureRole; path: string }[],
  voice: string | null,
) => callNativeOnly("mediaInputText", { provider, kind, images, voice }, (value) => decodeNative<string>(value));
export const conditionAnswerNative = (text: string) =>
  callNativeOnly("conditionAnswer", { text }, (value) => decodeNative<"yes" | "no" | null>(value));
