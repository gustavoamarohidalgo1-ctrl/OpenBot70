import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type {
  WorkflowEdge,
  WorkflowGraph,
  WorkflowMediaModel,
  WorkflowMediaSpecs,
  WorkflowNodeKind,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { StoredWorkflowStep } from "../src/backend/workflows/workflow-run-store";
import { type AnswerBasis, endedWithoutAnswer, feedsWorkingStep } from "../src/backend/workflows/workflow-walk";
import {
  agentFileInputsNative,
  agentHandoffTextNative,
  agentStepTextNative,
  conditionAnswerNative,
  conditionPromptNative,
  currentAnswersNative,
  endedWithoutAnswerNative,
  feedsWorkingStepNative,
  inputTextNative,
  mediaAccountNative,
  mediaImagesNative,
  mediaInputsNative,
  mediaInputTextNative,
  mediaStepPromptNative,
  mediaVoiceNative,
  modelStepPromptNative,
  nextActionsNative,
  resolveWorkflowWalkBinary,
  runScopeNative,
  soloInputsNative,
  stepRecordNative,
  unsupportedNodeNative,
  usedMediaSettingsNative,
  walksAlikeNative,
} from "../src/backend/workflows/workflow-walk-native";

const agentFileInputs = (...args: Parameters<typeof agentFileInputsNative>) =>
  Effect.runSync(agentFileInputsNative(...args));
const agentHandoffText = (...args: Parameters<typeof agentHandoffTextNative>) =>
  Effect.runSync(agentHandoffTextNative(...args));
const agentStepText = (...args: Parameters<typeof agentStepTextNative>) => Effect.runSync(agentStepTextNative(...args));
const conditionAnswer = (...args: Parameters<typeof conditionAnswerNative>) =>
  Effect.runSync(conditionAnswerNative(...args));
const conditionPrompt = (...args: Parameters<typeof conditionPromptNative>) =>
  Effect.runSync(conditionPromptNative(...args));
const currentAnswers = (...args: Parameters<typeof currentAnswersNative>) =>
  Effect.runSync(currentAnswersNative(...args));
const inputText = (...args: Parameters<typeof inputTextNative>) => Effect.runSync(inputTextNative(...args));
const mediaAccount = (...args: Parameters<typeof mediaAccountNative>) => Effect.runSync(mediaAccountNative(...args));
const mediaImages = (...args: Parameters<typeof mediaImagesNative>) => Effect.runSync(mediaImagesNative(...args));
const mediaInputs = (...args: Parameters<typeof mediaInputsNative>) => Effect.runSync(mediaInputsNative(...args));
const mediaInputText = (...args: Parameters<typeof mediaInputTextNative>) =>
  Effect.runSync(mediaInputTextNative(...args));
const mediaStepPrompt = (...args: Parameters<typeof mediaStepPromptNative>) =>
  Effect.runSync(mediaStepPromptNative(...args));
const mediaVoice = (...args: Parameters<typeof mediaVoiceNative>) => Effect.runSync(mediaVoiceNative(...args));
const modelStepPrompt = (...args: Parameters<typeof modelStepPromptNative>) =>
  Effect.runSync(modelStepPromptNative(...args));
const nextActions = (...args: Parameters<typeof nextActionsNative>) => Effect.runSync(nextActionsNative(...args));
const runScope = (...args: Parameters<typeof runScopeNative>) => Effect.runSync(runScopeNative(...args));
const soloInputs = (...args: Parameters<typeof soloInputsNative>) => Effect.runSync(soloInputsNative(...args));
const stepRecord = (...args: Parameters<typeof stepRecordNative>) => Effect.runSync(stepRecordNative(...args));
const unsupportedNode = (...args: Parameters<typeof unsupportedNodeNative>) =>
  Effect.runSync(unsupportedNodeNative(...args));
const usedMediaSettings = (...args: Parameters<typeof usedMediaSettingsNative>) =>
  Effect.runSync(usedMediaSettingsNative(...args));
const walksAlike = (...args: Parameters<typeof walksAlikeNative>) => Effect.runSync(walksAlikeNative(...args));
const OUT = resolve(import.meta.dirname, "../.openbot-build/workflow-walk-parity-e2e");

function nd(
  id: string,
  kind: WorkflowNodeKind,
  x = 0,
  y = 0,
  fields: WorkflowGraph["nodes"][number]["fields"] = {},
): WorkflowGraph["nodes"][number] {
  return { id, kind, at: { x, y }, fields };
}

function ed(id: string, from: string, to: string, branch?: "yes" | "no"): WorkflowEdge {
  return branch ? { id, from, to, type: "text", branch } : { id, from, to, type: "text" };
}

function wf(nodes: WorkflowGraph["nodes"], edges: WorkflowEdge[]): WorkflowGraph {
  return { nodes, edges, strokes: [] };
}

function step(
  nodeId: string,
  kind: WorkflowNodeKind,
  status: StoredWorkflowStep["status"],
  sequence: number,
  output: string | null = null,
  error: string | null = null,
  branch: "yes" | "no" | null = null,
  extra: { settings?: StoredWorkflowStep["settings"]; sources?: StoredWorkflowStep["sources"] } = {},
): StoredWorkflowStep {
  return {
    id: `step-${nodeId}-${sequence}`,
    workflowId: "wf-1",
    runId: "run-1",
    nodeId,
    attempt: 1,
    agentId: null,
    status,
    output,
    branch,
    error,
    startedAt: null,
    endedAt: null,
    kind,
    input: "",
    settings: extra.settings ?? null,
    sources: extra.sources ?? null,
    deliveryId: null,
    turnId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    sequence,
  };
}

function latestOf(...steps: StoredWorkflowStep[]): Map<string, StoredWorkflowStep> {
  return new Map(steps.map((entry) => [entry.nodeId, entry]));
}

function sorted(values: ReadonlySet<string>): string[] {
  return [...values].sort();
}

const chain = wf(
  [nd("t", "trigger"), nd("a", "agent", 100), nd("b", "agent", 200)],
  [ed("e1", "t", "a"), ed("e2", "a", "b")],
);

const joinGraph = wf(
  [nd("t", "trigger"), nd("a", "agent", 100), nd("b", "agent", 100, 100), nd("j", "llm", 200)],
  [ed("e1", "t", "a"), ed("e2", "t", "b"), ed("e3", "a", "j"), ed("e4", "b", "j")],
);

const conditionGraph = wf(
  [
    nd("t", "trigger"),
    nd("c", "condition", 100),
    nd("a", "agent", 200),
    nd("b", "agent", 200, 100),
    nd("d", "agent", 300),
  ],
  [ed("e1", "t", "c"), ed("e2", "c", "a", "yes"), ed("e3", "c", "b", "no"), ed("e4", "a", "d"), ed("e5", "b", "d")],
);

const loopGraph = wf(
  [nd("t", "trigger"), nd("a", "agent", 100), nd("b", "agent", 200), nd("c", "agent", 300)],
  [ed("e1", "t", "a"), ed("e2", "a", "b"), ed("e3", "b", "a"), ed("e4", "b", "c")],
);

const skippedGraph = wf(
  [nd("t", "trigger"), nd("a", "agent", 100), nd("s", "agent", 200), nd("j", "llm", 300)],
  [ed("e1", "t", "a"), ed("e2", "a", "s"), ed("e3", "a", "j"), ed("e4", "s", "j")],
);

async function compareActions(
  label: string,
  graph: WorkflowGraph,
  scope: ReadonlySet<string>,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
): Promise<void> {
  const expected = nextActions(graph, scope, latest);
  const actual = await runCauseEffect(nextActionsNative(graph, scope, latest));
  assert.deepEqual(actual, expected, `${label} nextActions differs`);
}

async function compareScope(
  label: string,
  graph: WorkflowGraph,
  start: { triggerNodeId: string | null; fromNodeId: string | null },
  answered: ReadonlySet<string>,
): Promise<void> {
  const expected = runScope(graph, start, answered);
  const actual = await runCauseEffect(runScopeNative(graph, start, answered));
  assert.deepEqual(sorted(actual.nodes), sorted(expected.nodes), `${label} scope nodes differ`);
  assert.deepEqual(sorted(actual.reused), sorted(expected.reused), `${label} scope reused differ`);
}

async function compareSolo(
  label: string,
  graph: WorkflowGraph,
  nodeId: string,
  answered: ReadonlyMap<string, StoredWorkflowStep>,
): Promise<void> {
  const expected = soloInputs(graph, nodeId, answered);
  const actual = await runCauseEffect(soloInputsNative(graph, nodeId, answered));
  assert.deepEqual(actual, expected, `${label} soloInputs differ`);
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const binary = resolveWorkflowWalkBinary();
  assert.ok(binary, "openbot-workflows binary not found. Run cargo build for the crate first.");
  const cases: string[] = [];

  const chainScope = runScope(chain, { triggerNodeId: "t", fromNodeId: null }, new Set());
  await compareActions("chain-no-steps", chain, chainScope.nodes, latestOf());
  cases.push("chain-no-steps");
  await compareActions("chain-trigger-done", chain, chainScope.nodes, latestOf(step("t", "trigger", "done", 1, "go")));
  cases.push("chain-trigger-done");
  await compareActions(
    "chain-a-done",
    chain,
    chainScope.nodes,
    latestOf(step("t", "trigger", "done", 1, "go"), step("a", "agent", "done", 2, "alpha")),
  );
  cases.push("chain-a-done");
  await compareActions(
    "retry-newer-input",
    chain,
    chainScope.nodes,
    latestOf(
      step("t", "trigger", "done", 1, "go"),
      step("a", "agent", "done", 4, "a2"),
      step("b", "agent", "done", 3, "b1"),
    ),
  );
  cases.push("retry-newer-input");
  await compareActions(
    "waiting-step",
    chain,
    chainScope.nodes,
    latestOf(step("t", "trigger", "done", 1, "go"), step("a", "agent", "running", 2)),
  );
  cases.push("waiting-step");

  const joinScope = runScope(joinGraph, { triggerNodeId: "t", fromNodeId: null }, new Set());
  const joinDone = latestOf(
    step("t", "trigger", "done", 1, "go"),
    step("a", "agent", "done", 2, "a-out"),
    step("b", "agent", "done", 3, "b-out"),
  );
  await compareActions("join-both-done", joinGraph, joinScope.nodes, joinDone);
  cases.push("join-both-done");
  const joinFailed = latestOf(
    step("t", "trigger", "done", 1, "go"),
    step("a", "agent", "failed", 2, null, "kaput token=supersecretvalue9"),
    step("b", "agent", "done", 3, "b-out"),
  );
  await compareActions("join-one-failed", joinGraph, joinScope.nodes, joinFailed);
  cases.push("join-one-failed");
  await compareSolo("join-solo-done", joinGraph, "j", joinDone);
  cases.push("join-solo-done");
  await compareSolo("join-solo-failed", joinGraph, "j", joinFailed);
  cases.push("join-solo-failed");

  const conditionScope = runScope(conditionGraph, { triggerNodeId: "t", fromNodeId: null }, new Set());
  await compareActions(
    "condition-yes-branch",
    conditionGraph,
    conditionScope.nodes,
    latestOf(step("t", "trigger", "done", 1, "go"), step("c", "condition", "done", 2, null, null, "yes")),
  );
  cases.push("condition-yes-branch");

  const loopScope = runScope(loopGraph, { triggerNodeId: "t", fromNodeId: null }, new Set());
  await compareActions(
    "loop-back-edge",
    loopGraph,
    loopScope.nodes,
    latestOf(
      step("t", "trigger", "done", 1, "go"),
      step("a", "agent", "done", 2, "a1"),
      step("b", "agent", "done", 3, "b1"),
    ),
  );
  cases.push("loop-back-edge");

  const skippedScope = runScope(skippedGraph, { triggerNodeId: "t", fromNodeId: null }, new Set());
  const skippedLatest = latestOf(
    step("t", "trigger", "done", 1, "go"),
    step("a", "agent", "failed", 2, null, "kaput"),
    step("s", "agent", "skipped", 5),
  );
  await compareActions("skipped-source-join", skippedGraph, skippedScope.nodes, skippedLatest);
  cases.push("skipped-source-join");
  await compareSolo("skipped-solo", skippedGraph, "j", skippedLatest);
  cases.push("skipped-solo");

  await compareScope("scope-from-node", chain, { triggerNodeId: null, fromNodeId: "b" }, new Set(["t", "a"]));
  cases.push("scope-from-node");
  await compareScope("scope-trigger", chain, { triggerNodeId: "t", fromNodeId: null }, new Set());
  cases.push("scope-trigger");
  await compareScope("scope-loop-from", loopGraph, { triggerNodeId: null, fromNodeId: "a" }, new Set(["t", "a", "b"]));
  cases.push("scope-loop-from");

  const compareCurrent = async (
    label: string,
    graph: WorkflowGraph,
    answered: ReadonlyMap<string, StoredWorkflowStep>,
    basisOf: (step: StoredWorkflowStep) => AnswerBasis | undefined,
    readStep: (stepId: string) => StoredWorkflowStep | undefined,
  ) => {
    const expected = currentAnswers(graph, answered, basisOf, readStep);
    const actual = await runCauseEffect(currentAnswersNative(graph, answered, basisOf, readStep));
    const normalize = (map: ReadonlyMap<string, StoredWorkflowStep>) =>
      [...map.entries()].map(([key, value]) => [key, value.id]).sort();
    assert.deepEqual(normalize(actual), normalize(expected), `${label} currentAnswers differs`);
  };

  const chainPromptX = wf(
    [nd("t", "trigger"), nd("a", "agent", 100, 0, { prompt: "x" }), nd("b", "agent", 200)],
    [ed("e1", "t", "a"), ed("e2", "a", "b")],
  );
  const chainPromptY = wf(
    [nd("t", "trigger"), nd("a", "agent", 100, 0, { prompt: "y" }), nd("b", "agent", 200)],
    [ed("e1", "t", "a"), ed("e2", "a", "b")],
  );
  const runAnswered = latestOf(
    step("t", "trigger", "done", 1, "go"),
    step("a", "agent", "done", 2, "a-out", null, null, { settings: { prompt: "x" } }),
    step("b", "agent", "done", 3, "b-out", null, null, { settings: {} }),
  );
  await compareCurrent(
    "current-run-unchanged",
    chainPromptX,
    runAnswered,
    (entry) => (entry.id === "step-a-2" ? { kind: "run", graph: chainPromptX } : undefined),
    () => undefined,
  );
  cases.push("current-run-unchanged");
  await compareCurrent(
    "current-run-changed",
    chainPromptX,
    runAnswered,
    (entry) => (entry.id === "step-a-2" ? { kind: "run", graph: chainPromptY } : undefined),
    () => undefined,
  );
  cases.push("current-run-changed");

  const chainModel = wf(
    [nd("t", "trigger"), nd("a", "agent", 100, 0, { model: "m2", prompt: "same" }), nd("b", "agent", 200)],
    [ed("e1", "t", "a"), ed("e2", "a", "b")],
  );
  const chainModelOld = wf(
    [nd("t", "trigger"), nd("a", "agent", 100, 0, { model: "m1", prompt: "same" }), nd("b", "agent", 200)],
    [ed("e1", "t", "a"), ed("e2", "a", "b")],
  );
  const retryAnswered = latestOf(
    step("t", "trigger", "done", 1, "go"),
    step("a", "agent", "done", 2, "a-out", null, null, { settings: { model: "m1", prompt: "same" } }),
    step("b", "agent", "done", 3, "b-out", null, null, { settings: {} }),
  );
  await compareCurrent(
    "current-retry-resolved-only",
    chainModel,
    retryAnswered,
    (entry) => (entry.id === "step-a-2" ? { kind: "retry", graph: chainModelOld } : undefined),
    () => undefined,
  );
  cases.push("current-retry-resolved-only");

  const chainPromptNew = wf(
    [nd("t", "trigger"), nd("a", "agent", 100, 0, { model: "m2", prompt: "new" }), nd("b", "agent", 200)],
    [ed("e1", "t", "a"), ed("e2", "a", "b")],
  );
  const retryChangedAnswered = latestOf(
    step("t", "trigger", "done", 1, "go"),
    step("a", "agent", "done", 2, "a-out", null, null, { settings: { model: "m1", prompt: "old" } }),
    step("b", "agent", "done", 3, "b-out", null, null, { settings: {} }),
  );
  await compareCurrent(
    "current-retry-prompt-changed",
    chainPromptNew,
    retryChangedAnswered,
    (entry) => (entry.id === "step-a-2" ? { kind: "retry", graph: chainModelOld } : undefined),
    () => undefined,
  );
  cases.push("current-retry-prompt-changed");

  const aloneGraph = wf([nd("t", "trigger"), nd("b", "agent", 100)], [ed("e1", "t", "b")]);
  const aloneAnswered = latestOf(
    step("b", "agent", "done", 2, "b-out", null, null, {
      settings: {},
      sources: [{ from: "a", type: "text", stepId: "step-a-9", attachmentId: null }],
    }),
  );
  await compareCurrent(
    "current-alone-source-missing",
    aloneGraph,
    aloneAnswered,
    () => ({ kind: "alone" }),
    (stepId) => (stepId === "step-a-9" ? step("a", "agent", "done", 9, "out") : undefined),
  );
  cases.push("current-alone-source-missing");

  const olderAnswered = latestOf(
    step("t", "trigger", "done", 1, "go"),
    step("a", "agent", "done", 5, "new"),
    step("b", "agent", "done", 3, "b-out", null, null, {
      settings: {},
      sources: [{ from: "a", type: "text", stepId: "step-a-2", attachmentId: null }],
    }),
  );
  await compareCurrent(
    "current-read-older-input",
    chain,
    olderAnswered,
    (entry) => (entry.id === "step-a-5" ? { kind: "run", graph: chain } : undefined),
    (stepId) => (stepId === "step-a-2" ? step("a", "agent", "done", 2, "old") : undefined),
  );
  cases.push("current-read-older-input");
  await compareCurrent(
    "current-read-older-same",
    chain,
    olderAnswered,
    (entry) => (entry.id === "step-a-5" ? { kind: "run", graph: chain } : undefined),
    (stepId) => (stepId === "step-a-2" ? step("a", "agent", "done", 2, "new") : undefined),
  );
  cases.push("current-read-older-same");

  const check = async (label: string, effect: ReturnType<typeof runCauseEffect>, expected: unknown) => {
    assert.deepEqual(await effect, expected, `${label} differs`);
    cases.push(label);
  };

  const mediaGraph = wf(
    [
      nd("t", "trigger"),
      nd("asset1", "asset", 100, 0, { fileId: "att-1" }),
      nd("img", "image", 100, 100),
      nd("j", "llm", 200),
    ],
    [
      ed("e1", "t", "asset1"),
      ed("e2", "t", "img"),
      { id: "e3", from: "asset1", to: "j", type: "file" },
      { id: "e4", from: "img", to: "j", type: "image" },
    ],
  );
  const mediaLatest = latestOf(step("img", "image", "done", 2, "img-att"));
  await check(
    "media-inputs",
    runCauseEffect(mediaInputsNative(mediaGraph, "j", mediaLatest)),
    mediaInputs(mediaGraph, "j", mediaLatest),
  );
  await check(
    "agent-file-inputs",
    runCauseEffect(agentFileInputsNative(mediaGraph, "j", mediaLatest)),
    agentFileInputs(mediaGraph, "j", mediaLatest),
  );
  const joinNode = mediaGraph.nodes[3];
  assert.ok(joinNode, "fixture join node");
  await check(
    "step-record",
    runCauseEffect(stepRecordNative(mediaGraph, joinNode, mediaLatest)),
    stepRecord(mediaGraph, joinNode, mediaLatest),
  );

  const specsImage: WorkflowMediaSpecs = {
    aspect: "1:1",
    duration: 5,
    resolution: "1024p",
    transparent: true,
    size: null,
    options: [],
  };
  const specsVideo: WorkflowMediaSpecs = { ...specsImage, aspect: "16:9", resolution: null, transparent: false };
  const modelImage: WorkflowMediaModel = {
    id: "m-img",
    provider: "codex",
    name: "M Img",
    maker: "Maker",
    subscription: "Maker plan",
    kinds: ["image"],
    voices: false,
    transparent: true,
  };
  const modelVideo: WorkflowMediaModel = {
    id: "m-vid",
    provider: "grok",
    name: "M Vid",
    maker: "Maker",
    subscription: "Maker plan",
    kinds: ["video"],
    voices: true,
  };
  await check(
    "used-media-settings-image",
    runCauseEffect(usedMediaSettingsNative("image", modelImage, specsImage)),
    usedMediaSettings("image", modelImage, specsImage),
  );
  await check(
    "used-media-settings-video",
    runCauseEffect(usedMediaSettingsNative("video", modelVideo, specsVideo)),
    usedMediaSettings("video", modelVideo, specsVideo),
  );
  await check(
    "media-images-video",
    runCauseEffect(
      mediaImagesNative({ firstFrame: "node-first", lastFrame: "node-last" }, "video", [
        { from: "node-first", attachmentId: "a1" },
        { from: "other", attachmentId: "a2" },
        { from: "node-last", attachmentId: "a3", file: true },
      ]),
    ),
    mediaImages({ firstFrame: "node-first", lastFrame: "node-last" }, "video", [
      { from: "node-first", attachmentId: "a1" },
      { from: "other", attachmentId: "a2" },
      { from: "node-last", attachmentId: "a3", file: true },
    ]),
  );
  await check(
    "media-voice-ok",
    runCauseEffect(mediaVoiceNative({ voice: "ara" }, "video", modelVideo)),
    mediaVoice({ voice: "ara" }, "video", modelVideo),
  );
  await check(
    "media-voice-bogus",
    runCauseEffect(mediaVoiceNative({ voice: "bogus" }, "video", modelVideo)),
    mediaVoice({ voice: "bogus" }, "video", modelVideo),
  );
  await check(
    "media-account",
    runCauseEffect(mediaAccountNative({ account: "acct-1" })),
    mediaAccount({ account: "acct-1" }),
  );
  await check(
    "media-account-default",
    runCauseEffect(mediaAccountNative({ account: "default" })),
    mediaAccount({ account: "default" }),
  );

  await check(
    "ended-without-answer",
    runCauseEffect(endedWithoutAnswerNative(skippedGraph, "s", skippedLatest)),
    endedWithoutAnswer(skippedGraph, "s", skippedLatest),
  );
  await check(
    "unsupported-asset-empty",
    runCauseEffect(unsupportedNodeNative(nd("asset1", "asset"))),
    unsupportedNode(nd("asset1", "asset")),
  );
  await check(
    "unsupported-trigger-message",
    runCauseEffect(unsupportedNodeNative(nd("t", "trigger", 0, 0, { trigger: "message" }))),
    unsupportedNode(nd("t", "trigger", 0, 0, { trigger: "message" })),
  );
  await check(
    "walks-alike-same",
    runCauseEffect(walksAlikeNative(chainPromptX, chainPromptX, "a")),
    walksAlike(chainPromptX, chainPromptX, "a"),
  );
  const conditionGraphNo = wf(
    [
      nd("t", "trigger"),
      nd("c", "condition", 100),
      nd("a", "agent", 200),
      nd("b", "agent", 200, 100),
      nd("d", "agent", 300),
    ],
    [ed("e1", "t", "c"), ed("e2", "c", "a", "no"), ed("e3", "c", "b", "yes"), ed("e4", "a", "d"), ed("e5", "b", "d")],
  );
  await check(
    "walks-alike-branch-diff",
    runCauseEffect(walksAlikeNative(conditionGraph, conditionGraphNo, "c")),
    walksAlike(conditionGraph, conditionGraphNo, "c"),
  );

  await check("input-text-empty", runCauseEffect(inputTextNative([])), inputText([]));
  await check(
    "input-text-parts",
    runCauseEffect(inputTextNative([" one ", "", " two "])),
    inputText([" one ", "", " two "]),
  );
  const longInput = "x".repeat(33_000);
  await check("input-text-truncated", runCauseEffect(inputTextNative([longInput])), inputText([longInput]));
  await check(
    "agent-step-text",
    runCauseEffect(agentStepTextNative("My WF", "Do it", "payload")),
    agentStepText("My WF", "Do it", "payload"),
  );
  await check(
    "agent-step-text-fallback",
    runCauseEffect(agentStepTextNative("My WF", "  ", "")),
    agentStepText("My WF", "  ", ""),
  );
  await check(
    "agent-handoff-append",
    runCauseEffect(agentHandoffTextNative("step text", 1)),
    agentHandoffText("step text", 1),
  );
  await check(
    "agent-handoff-insert",
    runCauseEffect(agentHandoffTextNative("head\n\n--- input ---\nbody", 3)),
    agentHandoffText("head\n\n--- input ---\nbody", 3),
  );
  await check(
    "model-step-prompt",
    runCauseEffect(modelStepPromptNative(" Sys ", " Prompt ", "input")),
    modelStepPrompt(" Sys ", " Prompt ", "input"),
  );
  await check(
    "media-step-prompt-codex",
    runCauseEffect(mediaStepPromptNative({ prompt: "a cat" }, "image", "", specsImage, "codex")),
    mediaStepPrompt({ prompt: "a cat" }, "image", "", specsImage, "codex"),
  );
  await check(
    "media-step-prompt-video",
    runCauseEffect(mediaStepPromptNative({}, "video", "frames", specsVideo, "codex")),
    mediaStepPrompt({}, "video", "frames", specsVideo, "codex"),
  );
  await check(
    "media-step-prompt-sunra",
    runCauseEffect(mediaStepPromptNative({ prompt: "sun" }, "image", "", specsImage, "sunra")),
    mediaStepPrompt({ prompt: "sun" }, "image", "", specsImage, "sunra"),
  );
  await check(
    "condition-prompt",
    runCauseEffect(conditionPromptNative("count > 2", "data")),
    conditionPrompt("count > 2", "data"),
  );
  await check("condition-prompt-defaults", runCauseEffect(conditionPromptNative(" ", "")), conditionPrompt(" ", ""));
  for (const [label, text] of [
    ["condition-answer-yes", "Yes, do it"],
    ["condition-answer-true", "TRUE"],
    ["condition-answer-no", "No."],
    ["condition-answer-null", "maybe"],
    ["condition-answer-prefixed", "123 yes"],
    ["condition-answer-yesterday", "yesterday"],
  ] as const) {
    await check(label, runCauseEffect(conditionAnswerNative(text)), conditionAnswer(text));
  }

  const feedsDirect = wf([nd("a", "agent"), nd("b", "agent", 100)], [ed("e1", "a", "b")]);
  await check(
    "feeds-direct",
    runCauseEffect(feedsWorkingStepNative(feedsDirect, "a")),
    feedsWorkingStep(feedsDirect, "a"),
  );
  const feedsThroughCondition = wf(
    [nd("a", "agent"), nd("c", "condition", 100), nd("b", "agent", 200)],
    [ed("e1", "a", "c"), ed("e2", "c", "b")],
  );
  await check(
    "feeds-through-condition",
    runCauseEffect(feedsWorkingStepNative(feedsThroughCondition, "a")),
    feedsWorkingStep(feedsThroughCondition, "a"),
  );
  const feedsThroughOutput = wf(
    [nd("a", "agent"), nd("o", "output", 100), nd("b", "agent", 200)],
    [ed("e1", "a", "o"), ed("e2", "o", "b")],
  );
  await check(
    "feeds-through-output-blocked",
    runCauseEffect(feedsWorkingStepNative(feedsThroughOutput, "a")),
    feedsWorkingStep(feedsThroughOutput, "a"),
  );
  const feedsImageEdge = wf(
    [nd("a", "agent"), nd("b", "agent", 100)],
    [{ id: "e1", from: "a", to: "b", type: "image" }],
  );
  await check(
    "feeds-image-edge",
    runCauseEffect(feedsWorkingStepNative(feedsImageEdge, "a")),
    feedsWorkingStep(feedsImageEdge, "a"),
  );
  const feedsCycle = wf(
    [nd("a", "agent"), nd("c1", "condition", 100), nd("c2", "condition", 200), nd("b", "agent", 300)],
    [ed("e1", "a", "c1"), ed("e2", "c1", "c2"), ed("e3", "c2", "c1"), ed("e4", "c2", "b")],
  );
  await check(
    "feeds-cycle",
    runCauseEffect(feedsWorkingStepNative(feedsCycle, "a")),
    feedsWorkingStep(feedsCycle, "a"),
  );
  await check(
    "feeds-missing-node",
    runCauseEffect(feedsWorkingStepNative(feedsDirect, "nope")),
    feedsWorkingStep(feedsDirect, "nope"),
  );

  await check(
    "media-input-codex-refs",
    runCauseEffect(mediaInputTextNative("codex", "image", [{ role: "reference", path: "/a.png" }], null)),
    mediaInputText("codex", "image", [{ role: "reference", path: "/a.png" }], null),
  );
  await check(
    "media-input-codex-empty",
    runCauseEffect(mediaInputTextNative("codex", "image", [], null)),
    mediaInputText("codex", "image", [], null),
  );
  await check(
    "media-input-image-refs",
    runCauseEffect(
      mediaInputTextNative(
        "grok",
        "image",
        [
          { role: "reference", path: "/a.png" },
          { role: "reference", path: "/b.png" },
        ],
        null,
      ),
    ),
    mediaInputText(
      "grok",
      "image",
      [
        { role: "reference", path: "/a.png" },
        { role: "reference", path: "/b.png" },
      ],
      null,
    ),
  );
  const manyRefs = Array.from({ length: 16 }, (_, index) => ({ role: "reference" as const, path: `/r${index}.png` }));
  await check(
    "media-input-video-full",
    runCauseEffect(
      mediaInputTextNative(
        "grok",
        "video",
        [{ role: "first", path: "/first.png" }, { role: "last", path: "/last.png" }, ...manyRefs],
        "ara",
      ),
    ),
    mediaInputText(
      "grok",
      "video",
      [{ role: "first", path: "/first.png" }, { role: "last", path: "/last.png" }, ...manyRefs],
      "ara",
    ),
  );
  await check(
    "media-input-video-empty",
    runCauseEffect(mediaInputTextNative("grok", "video", [], null)),
    mediaInputText("grok", "video", [], null),
  );

  const report = { ok: true, binary, cases, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, scenariosEqual: true, cases })}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
