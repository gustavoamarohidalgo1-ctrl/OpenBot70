import type { WorkflowGitHubEvent, WorkflowGraph, WorkflowNodeKind } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nativeRequestModes, requireNative } from "../native-request";
import type { NewWorkflowStep } from "./workflow-run-store-types";

export type WorkflowErrorKey =
  | "error.backend.channelArchived"
  | "error.backend.channelNotFound"
  | "error.workflow.agentMissing"
  | "error.workflow.agentStepEnded"
  | "error.workflow.agentStepStopped"
  | "error.workflow.conditionUnclear"
  | "error.workflow.githubChoseNothing"
  | "error.workflow.githubUncertain"
  | "error.workflow.handoffFailed"
  | "error.workflow.interrupted"
  | "error.workflow.mediaEmptyRequest"
  | "error.workflow.modelUnavailable"
  | "error.workflow.newerSteps"
  | "error.workflow.nodeMissing"
  | "error.workflow.nodeUnsupported"
  | "error.workflow.notRetryable"
  | "error.workflow.outputChannelFailed"
  | "error.workflow.outputChannelMissing"
  | "error.workflow.outputConnectionOff"
  | "error.workflow.outputNotRunning"
  | "error.workflow.outputPlaceMissing"
  | "error.workflow.outputRefused"
  | "error.workflow.outputUncertain"
  | "error.workflow.stepMissing";
const WORKFLOW_ERROR_KEYS: readonly WorkflowErrorKey[] = [
  "error.backend.channelArchived",
  "error.backend.channelNotFound",
  "error.workflow.agentMissing",
  "error.workflow.agentStepEnded",
  "error.workflow.agentStepStopped",
  "error.workflow.conditionUnclear",
  "error.workflow.githubChoseNothing",
  "error.workflow.githubUncertain",
  "error.workflow.handoffFailed",
  "error.workflow.interrupted",
  "error.workflow.mediaEmptyRequest",
  "error.workflow.modelUnavailable",
  "error.workflow.newerSteps",
  "error.workflow.nodeMissing",
  "error.workflow.nodeUnsupported",
  "error.workflow.notRetryable",
  "error.workflow.outputChannelFailed",
  "error.workflow.outputChannelMissing",
  "error.workflow.outputConnectionOff",
  "error.workflow.outputNotRunning",
  "error.workflow.outputPlaceMissing",
  "error.workflow.outputRefused",
  "error.workflow.outputUncertain",
  "error.workflow.stepMissing",
];

const callNative = nativeRequestModes("openbot_workflows")("utf8_growing");

function decodeNative<T>(value: unknown): T {
  return JSON.parse(JSON.stringify(value));
}

function unionValue<T extends string>(values: readonly T[], value: string): T {
  if (!values.some((entry) => entry === value)) throw new Error("Native operation is unavailable.");
  return JSON.parse(JSON.stringify(value));
}

function record<T>(op: string, fields: DynamicRecord): T {
  return decodeNative<T>(requireNative(callNative.select("record", { op, ...fields })));
}

function text(op: string, fields: DynamicRecord): string {
  return requireNative(callNative.select("text", { op, ...fields }));
}

function strings(op: string, fields: DynamicRecord): string[] {
  return requireNative(callNative.select("strings", { op, ...fields }));
}

function boolean(op: string, fields: DynamicRecord): boolean {
  return requireNative(callNative.select("boolean", { op, ...fields }));
}

function number(op: string, fields: DynamicRecord): number {
  return requireNative(callNative.select("number", { op, ...fields }));
}

function nullableNumber(op: string, fields: DynamicRecord): number | null {
  return requireNative(callNative.select("nullableNumber", { op, ...fields }));
}

export function workflowStateCreateNative(): number {
  return number("createState", {});
}

export function workflowStateDropNative(state: number): boolean {
  return boolean("dropState", { id: state });
}

export function workflowQueueShownNative(
  state: number,
  step: {
    readonly stepId: string;
    readonly kind: string;
    readonly status: string;
    readonly hasDelivery: boolean;
    readonly deliveryStatus: string | null;
  },
): { waiting: boolean } {
  return record("queueShown", { id: state, ...step });
}

export function workflowQueueSettleNative(state: number, stepId: string): { removed: boolean } {
  return record("queueSettle", { id: state, stepId });
}

export function workflowQueueDeliveryNative(
  state: number,
  stepId: string,
  status: string,
): { changed: boolean; queued: boolean } {
  return record("queueDelivery", { id: state, stepId, status });
}

export function workflowQueueIdsNative(state: number): string[] {
  return strings("queueIds", { id: state });
}

export function workflowPaidAddNative(state: number, stepId: string): boolean {
  return boolean("paidAdd", { id: state, stepId });
}

export function workflowPaidDeleteNative(state: number, stepId: string): boolean {
  return boolean("paidDelete", { id: state, stepId });
}

export function workflowPaidHasNative(state: number, stepId: string): boolean {
  return boolean("paidHas", { id: state, stepId });
}

export function workflowManualKeyNative(requestId: string): string {
  return text("idempotencyKey", { kind: "manual", requestId });
}

export function workflowRetryKeyNative(requestId: string): string {
  return text("idempotencyKey", { kind: "retry", requestId });
}

export function workflowScheduleKeyNative(nodeId: string, scheduledFor: string): string {
  return text("idempotencyKey", { kind: "schedule", nodeId, scheduledFor });
}

export function workflowWebhookKeyNative(nodeId: string, deliveryId: string): string {
  return text("idempotencyKey", { kind: "webhook", nodeId, deliveryId });
}

export function workflowGithubKeyNative(nodeId: string, deliveryId: string): string {
  return text("idempotencyKey", { kind: "github", nodeId, deliveryId });
}

export function workflowDiscordKeyNative(nodeId: string, messageId: string): string {
  return text("idempotencyKey", { kind: "discord", nodeId, messageId });
}

export function workflowTelegramKeyNative(nodeId: string, connectionId: string, messageId: string): string {
  return text("idempotencyKey", { kind: "telegram", nodeId, connectionId, messageId });
}

export function workflowSlackKeyNative(nodeId: string, channelId: string, messageId: string): string {
  return text("idempotencyKey", { kind: "slack", nodeId, channelId, messageId });
}

export function workflowStepKeyNative(stepId: string, answer = false): string {
  return text("idempotencyKey", { kind: "workflowStep", stepId, answer });
}

export function workflowLastKeyNative(requestId: string): string {
  return text("idempotencyKey", { kind: "last", requestId });
}

export function agentTaskTextNative(task: string, hasFields: boolean, answerAsk: string): string {
  return text("agentTaskText", { task, hasFields, answerAsk });
}

export function modelPromptWithAskNative(prompt: string, hasFields: boolean, answerAsk: string): string {
  return text("modelPromptWithAsk", { prompt, hasFields, answerAsk });
}

export function answerRetryPromptNative(prompt: string, answer: string, fixAsk: string): string {
  return text("answerRetryPrompt", { prompt, answer, fixAsk });
}

export interface GenerationOutcomePlan {
  kind: "failedText" | "readAnswer" | "doneSuccess" | "condition";
  message?: string;
}

export function generationOutcomePlanNative(fields: {
  readonly failed: boolean;
  readonly errorMessage: string;
  readonly hasFields: boolean;
  readonly condition: boolean;
}): GenerationOutcomePlan {
  return record("generationOutcomePlan", fields);
}

export interface GenerationAnswerStage {
  kind: "done" | "retry";
  output?: string;
}

export function generationAnswerStageNative(fields: {
  readonly firstHasOutput: boolean;
  readonly firstOutput: string | null;
}): GenerationAnswerStage {
  return record("generationAnswerStage", fields);
}

export interface GenerationFinalPlan {
  kind: "failedText" | "done" | "answerInvalid";
  message?: string;
  output?: string;
}

export function generationFinalPlanNative(fields: {
  readonly failed: boolean;
  readonly errorMessage: string;
  readonly hasOutput: boolean;
  readonly output: string | null;
}): GenerationFinalPlan {
  return record("generationFinalPlan", fields);
}

export interface SettlePlan {
  readonly kind: "settle" | "none" | "queue" | "freeCompleted" | "fieldsCompleted";
  readonly status?: "done" | "failed" | "stopped";
  readonly output?: string | null;
  readonly error?: string | null;
  readonly errorKey?: WorkflowErrorKey;
  readonly branch?: "yes" | "no";
  readonly attachTurn?: boolean;
  readonly queued?: boolean;
}

export function conditionOutcomeNative(branch: string | null, input: string): SettlePlan {
  return record("conditionOutcome", { branch, input });
}

export function outputErrorKeyNative(reason: string | null): WorkflowErrorKey {
  return unionValue<WorkflowErrorKey>(WORKFLOW_ERROR_KEYS, text("outputErrorKey", { reason }));
}

export function mediaEmptyNative(prompt: string, input: string, imageCount: number): boolean {
  return boolean("mediaEmpty", { prompt, input, imageCount });
}

export interface MediaRequestPlan {
  readonly kind: "settle" | "generate";
  readonly status?: "failed";
  readonly errorKey?: WorkflowErrorKey;
  readonly gate?: "credits" | "subscription";
  readonly trackPaid?: boolean;
  readonly requestDetails?: boolean;
  readonly openbot?: boolean;
}

export function mediaRequestPlanNative(fields: {
  readonly prompt: string;
  readonly input: string;
  readonly imageCount: number;
  readonly hasGenerateMedia: boolean;
  readonly hasModel: boolean;
  readonly provider: string | null;
  readonly resumed: boolean;
}): MediaRequestPlan {
  return record("mediaRequestPlan", fields);
}

export function mediaPathsSupportedNative(paths: readonly string[]): boolean {
  return boolean("mediaPathsSupported", { paths: [...paths] });
}

export function resumesPaidMediaNative(fields: {
  readonly kind: string;
  readonly status: string;
  readonly nodePresent: boolean;
  readonly model: string | null;
}): boolean {
  return boolean("resumesPaidMedia", fields);
}

export function answerGapKeyNative(setup: boolean): "error.workflow.answerSetup" | "error.workflow.answerSourceEnded" {
  return unionValue<"error.workflow.answerSetup" | "error.workflow.answerSourceEnded">(
    ["error.workflow.answerSetup", "error.workflow.answerSourceEnded"],
    text("answerGapKey", { setup }),
  );
}

export function deliveryPlanNative(fields: {
  readonly hasDeliveryId: boolean;
  readonly hasAgentId: boolean;
  readonly deliveryPresent: boolean;
  readonly deliveryStatus: string | null;
  readonly deliveryError: string | null;
  readonly turnIdPresent: boolean;
  readonly fieldsCount: number;
  readonly hasToolAnswer: boolean;
  readonly toolAnswer: string | null;
}): SettlePlan {
  return record("deliveryPlan", fields);
}

export interface AnswerResolvePlan {
  readonly kind: "settle" | "invalid";
  readonly status?: "done";
  readonly output?: string;
}

export function answerResolvePlanNative(fields: {
  readonly outputEmpty: boolean;
  readonly quietHasOutput: boolean;
  readonly quietOutput: string | null;
  readonly readHasOutput: boolean;
  readonly readOutput: string | null;
}): AnswerResolvePlan {
  return record("answerResolvePlan", fields);
}

export interface AnswerFixPlan {
  readonly kind: "settle" | "changed" | "answerInvalid";
  readonly status?: "failed";
  readonly errorKey?: WorkflowErrorKey;
}

export function answerFixPlanNative(fix: "sent" | "failed" | "repeated"): AnswerFixPlan {
  return record("answerFixPlan", { fix });
}

export interface OutputPlan {
  readonly kind: "settle" | "post";
  readonly status?: "done" | "failed";
  readonly output?: string;
  readonly error?: string;
  readonly errorKey?: WorkflowErrorKey;
  readonly connectionId?: string;
  readonly placeId?: string;
  readonly channelId?: string;
  readonly text?: string;
}

export function sendOutputPlanNative(fields: {
  readonly connectionId: string;
  readonly placeId: string;
  readonly input: string;
  readonly connectionOn: boolean;
}): OutputPlan {
  return record("sendOutputPlan", fields);
}

export function channelNotePlanNative(fields: {
  readonly channelId: string;
  readonly input: string;
  readonly hasChannelPost: boolean;
}): OutputPlan {
  return record("channelNotePlan", fields);
}

export function channelPostOutcomeNative(posted: "posted" | "missing" | "archived" | "failed"): OutputPlan {
  return record("channelPostOutcome", { posted });
}

export interface ResumeOutputPlan {
  readonly kind: "startPost" | "markUncertain" | "settle";
  readonly status?: "done" | "failed";
  readonly output?: string;
  readonly errorKey?: WorkflowErrorKey;
  readonly reason?: string;
  readonly endStatus?: string;
}

export function resumeOutputPlanNative(fields: {
  readonly outputPresent: boolean;
  readonly status: string | null;
  readonly reason: string | null;
  readonly input: string;
}): ResumeOutputPlan {
  return record("resumeOutputPlan", fields);
}

export function sendChatPlanNative(fields: {
  readonly hasError: boolean;
  readonly error: string;
  readonly action: string;
  readonly emoji: string;
  readonly text: string;
  readonly connectionOn: boolean;
}): OutputPlan {
  return record("sendChatPlan", fields);
}

export interface PostResultPlan {
  readonly posted: boolean;
  readonly outputStatus: "sent" | "failed" | "uncertain";
  readonly reason: string | null;
  readonly status: "done" | "failed";
  readonly errorKey?: WorkflowErrorKey;
}

export function postResultPlanNative(fields: {
  readonly posted: boolean;
  readonly failure: string | null;
}): PostResultPlan {
  return record("postResultPlan", fields);
}

export interface ExecutePlan {
  readonly action: string;
  readonly branch?: "yes" | "no";
}

export function executePlanNative(fields: {
  readonly kind: string;
  readonly target: string;
  readonly checkPresent: boolean;
  readonly checkValid: boolean;
  readonly checkPasses: boolean;
}): ExecutePlan {
  return record("executePlan", fields);
}

export function triggerOutputPlanNative(fields: {
  readonly payload: string | null;
  readonly runPresent: boolean;
  readonly triggerField: string;
}): { readonly kind: "payload"; readonly text: string } | { readonly kind: "schedule" } | { readonly kind: "empty" } {
  return record("triggerOutputPlan", fields);
}

export interface AgentRunContext {
  readonly id: string;
  readonly routineId: string;
  readonly routineName: string;
  readonly scheduledFor: string;
}

export function agentRunContextNative(fields: {
  readonly stepId: string;
  readonly runId: string | null;
  readonly workflowId: string;
  readonly title: string;
  readonly runPresent: boolean;
  readonly runScheduledFor: string | null;
  readonly runStartedAt: string | null;
  readonly stepCreatedAt: string;
}): AgentRunContext {
  return record("agentRunContext", fields);
}

export function githubActionKeyNative(fields: {
  readonly stepId: string;
  readonly runId: string | null;
  readonly nodeId: string;
  readonly runSteps: readonly { readonly id: string; readonly nodeId: string; readonly status: string }[];
}): string {
  return text("githubActionKey", fields);
}

export function githubSendDecisionNative(fields: {
  readonly recordPresent: boolean;
  readonly recordStatus: string | null;
  readonly recordStepId: string | null;
  readonly stepId: string;
  readonly repeatable: boolean;
}): "replay" | "uncertain" | "start" {
  return unionValue<"replay" | "uncertain" | "start">(
    ["replay", "uncertain", "start"],
    text("githubSendDecision", fields),
  );
}

export interface RunEndPlan {
  readonly stop: boolean;
  readonly rearm: boolean;
  readonly sweep: boolean;
  readonly runEnded: boolean;
}

export function runEndPlanNative(fields: {
  readonly status: string;
  readonly source: string;
  readonly hasGithubItem: boolean;
}): RunEndPlan {
  return record("runEndPlan", fields);
}

export function stopNowSkipNative(fields: {
  readonly paid: boolean;
  readonly working: boolean;
  readonly resumesPaid: boolean;
}): boolean {
  return boolean("stopNowSkip", fields);
}

export function sweepStepPlanNative(fields: {
  readonly status: string;
  readonly runId: string | null;
  readonly runUnreadable: boolean;
  readonly kind: string;
  readonly hasDeliveryId: boolean;
  readonly working: boolean;
}): "skip" | "sendAgent" | "settleDelivery" | "resumeImage" | "resumeOutput" | "failInterrupted" | "resolveNode" {
  return unionValue<
    "skip" | "sendAgent" | "settleDelivery" | "resumeImage" | "resumeOutput" | "failInterrupted" | "resolveNode"
  >(
    ["skip", "sendAgent", "settleDelivery", "resumeImage", "resumeOutput", "failInterrupted", "resolveNode"],
    text("sweepStepPlan", fields),
  );
}

export interface StartRunPlan {
  readonly kind: "missingNode" | "run";
  readonly fromId?: string | null;
  readonly triggerIds?: string[];
  readonly given?: string | null;
  readonly idempotencyKey?: string;
  readonly payload?: string | null;
}

export function startRunPlanNative(fields: {
  readonly fromProvided: boolean;
  readonly fromId: string | null;
  readonly nodes: readonly { readonly id: string; readonly kind: string }[];
  readonly requestId: string;
  readonly runInput: string | null;
}): StartRunPlan {
  return record("startRunPlan", fields);
}

export interface BeginPlan {
  readonly kind: "refuse" | "proceed" | "run";
  readonly code?: "refused" | "missing";
  readonly errorKey?: WorkflowErrorKey;
  readonly start?: { readonly triggerNodeId: string | null; readonly fromNodeId: string | null };
}

export function beginStartPlanNative(fields: {
  readonly fromPresent: boolean;
  readonly fromKind: string | null;
  readonly fromId: string | null;
  readonly needsNewerApp: boolean;
}): BeginPlan {
  return record("beginStartPlan", fields);
}

export function beginScopeCheckNative(unsupported: boolean): BeginPlan {
  return record("beginScopeCheck", { unsupported });
}

export type ReusedStepPlan = NewWorkflowStep;

export function reusedStepPlansNative(fields: {
  readonly workflowId: string;
  readonly runId: string;
  readonly reused: readonly { readonly nodeId: string; readonly earlier: unknown }[];
}): ReusedStepPlan[] {
  return decodeNative<ReusedStepPlan[]>(
    requireNative(callNative.select("array", { op: "reusedStepPlans", ...fields })),
  );
}

export interface RetryStepPlan {
  readonly kind: "refuse" | "newRun" | "retryHere";
  readonly code?: "missing" | "refused";
  readonly errorKey?: WorkflowErrorKey;
  readonly useCurrentNode?: boolean;
  readonly reopen?: boolean;
}

export function retryStepPlanNative(fields: {
  readonly failedPresent: boolean;
  readonly failedStatus: string | null;
  readonly runPresent: boolean;
  readonly runOpen: boolean;
  readonly currentNodePresent: boolean;
  readonly ranNodePresent: boolean;
  readonly alike: boolean;
}): RetryStepPlan {
  return record("retryStepPlan", fields);
}

export function latestStepSelectionNative(
  steps: readonly { readonly id: string; readonly nodeId: string; readonly attempt: number; readonly status: string }[],
  statusFilter: string | null = null,
): string[] {
  return strings("latestStepSelection", { steps: [...steps], statusFilter });
}

export function decidePlanNative(approved: boolean): {
  readonly end: { readonly status: "done"; readonly useInput: true } | { readonly status: "stopped" };
  readonly action: "advance" | "stop";
} {
  return record("decidePlan", { approved });
}

export function stepCreateMetaNative(fields: {
  readonly failedPresent: boolean;
  readonly failedRunId: string | null;
  readonly failedKind: string | null;
  readonly nodeKind: string;
}): { readonly runId: string | null; readonly kind: WorkflowNodeKind } {
  return record("stepCreateMeta", fields);
}

export function startStepInputPlanNative(inputsNull: boolean, failedPresent: boolean): boolean {
  return boolean("startStepInputPlan", { inputsNull, failedPresent });
}

export function stepExecutePlanNative(fields: {
  readonly status: string;
  readonly hasDeliveryId: boolean;
  readonly working: boolean;
}): boolean {
  return boolean("stepExecutePlan", fields);
}

export function toolAnswerPrecheckNative(
  foundCount: number,
  fieldsCount: number,
): "none" | "several" | "free" | "read" {
  return unionValue<"none" | "several" | "free" | "read">(
    ["none", "several", "free", "read"],
    text("toolAnswerPrecheck", { foundCount, fieldsCount }),
  );
}

export function toolAnswerAfterReadNative(problemCount: number, kept: boolean): "problems" | "saved" | "none" {
  return unionValue<"problems" | "saved" | "none">(
    ["problems", "saved", "none"],
    text("toolAnswerAfterRead", { problemCount, kept }),
  );
}

export function workflowScopeNative(fields: {
  readonly workflowId: string;
  readonly graph: WorkflowGraph | null;
  readonly stepAgentId: string | null;
}): { readonly workflowId: string; readonly agentIds: string[] } {
  return record("workflowScope", fields);
}

export interface WebhookPlan {
  readonly kind:
    | "gone"
    | "duplicate"
    | "proceed"
    | "ignored"
    | "badAnswer"
    | "tooLarge"
    | "busy"
    | "propagate"
    | "started"
    | "stop";
  readonly reason?: "refused" | "busy";
  readonly idempotencyKey?: string;
}

export function webhookPrecheckNative(fields: {
  readonly detailPresent: boolean;
  readonly triggerPresent: boolean;
  readonly triggerKind: string | null;
  readonly triggerField: string | null;
  readonly duplicate: boolean;
}): WebhookPlan {
  return record("webhookPrecheck", fields);
}

export function webhookPausedPlanNative(paused: boolean): WebhookPlan {
  return record("webhookPausedPlan", { paused });
}

export function webhookAnswerPlanNative(problemCount: number): WebhookPlan {
  return record("webhookAnswerPlan", { problemCount });
}

export function webhookGateNative(fields: {
  readonly payloadLength: number;
  readonly limit: number;
  readonly openRun: boolean;
}): WebhookPlan {
  return record("webhookGate", fields);
}

export function webhookStartPlanNative(
  outcome: "failureNonStore" | "failureStore" | "successNotCreated" | "successCreated",
): WebhookPlan {
  return record("webhookStartPlan", { outcome });
}

export function startScheduledPrecheckNative(fields: {
  readonly detailPresent: boolean;
  readonly triggerPresent: boolean;
  readonly triggerKind: string | null;
  readonly triggerField: string | null;
  readonly paused: boolean;
  readonly occurrencePresent: boolean;
  readonly triggerMatches: boolean;
  readonly openRun: boolean;
  readonly nodeId: string;
  readonly scheduledFor: string;
}): WebhookPlan {
  return record("startScheduledPrecheck", fields);
}

export interface MentionTriggerSelection {
  readonly workflowId: string;
  readonly nodeId: string;
}

export function mentionTriggerSelectionNative(
  workflows: readonly {
    readonly workflowId: string;
    readonly paused: boolean;
    readonly needsNewerApp: boolean;
    readonly nodes: readonly { readonly id: string; readonly matches: boolean }[];
  }[],
): MentionTriggerSelection[] {
  return decodeNative<MentionTriggerSelection[]>(
    requireNative(callNative.select("array", { op: "mentionTriggerSelection", workflows: [...workflows] })),
  );
}

export function mentionOpenPlanNative(openCount: number, sameMessage: boolean): "started" | "skip" | "start" {
  const result = record<{ readonly kind: string }>("mentionOpenPlan", { openCount, sameMessage });
  return unionValue<"started" | "skip" | "start">(["started", "skip", "start"], result.kind);
}

export function mentionResultNative(started: boolean): "started" | "skipped" {
  return unionValue<"started" | "skipped">(["started", "skipped"], text("mentionResult", { started }));
}

export interface GithubTriggerSelection {
  readonly workflowId: string;
  readonly nodeId: string;
  readonly event: WorkflowGitHubEvent;
  readonly repositories: string[];
}

export function githubTriggerSelectionNative(
  workflows: readonly {
    readonly workflowId: string;
    readonly paused: boolean;
    readonly needsNewerApp: boolean;
    readonly nodes: readonly { readonly id: string; readonly event: string | null; readonly repositories: string[] }[];
  }[],
): GithubTriggerSelection[] {
  return decodeNative<GithubTriggerSelection[]>(
    requireNative(callNative.select("array", { op: "githubTriggerSelection", workflows: [...workflows] })),
  );
}

export function githubWatchedRepositoriesNative(
  triggers: readonly { readonly repositories: readonly string[] }[],
): string[] {
  return strings("githubWatchedRepositories", { triggers: [...triggers] });
}

export function githubChainTooLongNative(count: number): boolean {
  return boolean("githubChainTooLong", { count });
}

export function githubStartWaitingPolicyNative(fields: {
  readonly runOpen: boolean;
  readonly detailPresent: boolean;
  readonly triggerFound: boolean;
  readonly paused: boolean;
  readonly causedByBot: boolean;
  readonly chainTooLong: boolean;
}): "continue" | "refused" | "chain" | "start" {
  return unionValue<"continue" | "refused" | "chain" | "start">(
    ["continue", "refused", "chain", "start"],
    text("githubStartWaitingPolicy", fields),
  );
}

export interface GithubReceivePolicy {
  readonly kind: "continue" | "skip" | "waiting" | "start";
  readonly reason?: "filter" | "self" | "chain" | "refused";
}

export function githubReceivePolicyNative(fields: {
  readonly hasDelivery: boolean;
  readonly filterRefuses: boolean;
  readonly causedByBot: boolean;
  readonly selfCaused: boolean;
  readonly chainTooLong: boolean;
  readonly itemBusy: boolean;
  readonly detailPresent: boolean;
}): GithubReceivePolicy {
  return record("githubReceivePolicy", fields);
}

export function githubOfflinePlanNative(
  triggers: readonly {
    readonly workflowId: string;
    readonly nodeId: string;
    readonly event: WorkflowGitHubEvent;
  }[],
): {
  readonly deliveries: { readonly workflowId: string; readonly nodeId: string; readonly event: WorkflowGitHubEvent }[];
  readonly workflowIds: string[];
} {
  return record("githubOfflinePlan", { triggers: [...triggers] });
}

export function githubLastEventEligibilityNative(
  triggerPresent: boolean,
  repositoriesCount: number,
  event: string | null,
): boolean {
  return boolean("githubLastEventEligibility", { triggerPresent, repositoriesCount, event });
}

export function githubRepositoryMatchesNative(repositories: readonly string[], repository: string): boolean {
  return boolean("githubRepositoryMatches", { repositories: [...repositories], repository });
}

export function githubFirstMatchingFactNative(
  candidates: readonly { readonly present: boolean; readonly matches: boolean; readonly filterRefuses: boolean }[],
): number | null {
  return nullableNumber("githubFirstMatchingFact", { candidates: [...candidates] });
}

export function githubChoiceMergeNative(fields: {
  readonly chooseLabels: boolean;
  readonly choosePerson: boolean;
  readonly chosenPresent: boolean;
  readonly labels: readonly string[];
  readonly people: readonly string[];
  readonly chosenLabels: readonly string[];
  readonly chosenPeople: readonly string[];
}): {
  readonly kind: "ok" | "fail";
  readonly errorKey?: WorkflowErrorKey;
  readonly labels?: string[];
  readonly people?: string[];
} {
  return record("githubChoiceMerge", fields);
}

export function githubStartFailureNative(
  code: string,
  repeatable: boolean,
  message: string,
): {
  readonly kind: "key" | "message";
  readonly errorKey?: WorkflowErrorKey;
  readonly message?: string;
} {
  return record("githubStartFailure", { code, repeatable, message });
}
