import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isFixedSourceText, sourceText } from "@openbot/i18n/source";
import { redactText } from "@openbot/logging";
import { classifyFailure } from "@openbot/telemetry";
import { isSpentBalanceDiagnostic } from "../src/backend/agent/provider-diagnostics";
import { providerLabel } from "../src/backend/agent/thread-items";
import {
  workflowGenerationError,
  workflowMediaAnswerError,
  workflowMediaError,
} from "../src/backend/agent/workflow-generation-error";
import {
  callNative,
  type GenerationErrorInput,
  workflowErrorText,
  workflowMediaAnswerErrorNative,
  workflowMediaErrorNative,
} from "../src/backend/agent/workflow-generation-error-native";
import type { AgentProvider } from "../src/backend/agent-client";

function workflowGenerationErrorNative(input: GenerationErrorInput): string | undefined {
  const code = callNative.api.generationError(input);
  switch (code) {
    case "passthrough":
      return input.message ?? undefined;
    case "signInExpired":
      return sourceText("error.provider.signInExpired", { provider: input.providerLabelText });
    case "timedOut":
      return sourceText("error.workflow.modelTimedOut");
    default:
      return workflowErrorText(code, input.reason);
  }
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "workflow-generation-error-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function err(message: string, causeMessage?: string): Error {
  const error = new Error(message);
  if (causeMessage !== undefined) error.cause = new Error(causeMessage);
  return error;
}

function codedError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

function reasonOf(failure: Error | null, redact: (text: string) => string): string | null {
  const said = failure?.cause instanceof Error ? failure.cause.message : "";
  const text = redact(said)
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^(?:[A-Za-z]*Error:\s*)+/u, "");
  if (!text || isFixedSourceText(text)) return null;
  const characters = Array.from(text);
  return characters.length > 300 ? `${characters.slice(0, 299).join("")}…` : text;
}

type Redact = (text: string) => string;
const identity: Redact = (text) => text;

function generationInput(cause: unknown, provider: AgentProvider, redact: Redact) {
  const failure = cause instanceof Error ? cause : null;
  const said = failure?.cause instanceof Error ? failure.cause : null;
  return {
    message: failure?.message ?? null,
    imageUnsupportedMessage: sourceText("error.workflow.modelImageUnsupported"),
    imageTypeMessage: sourceText("error.workflow.modelImageType"),
    profileToolUseMessage: sourceText("error.agent.profileToolUse"),
    causeClassified: said ? classifyFailure(said) : "unknown",
    failureClassified: classifyFailure(failure),
    hasCause: said !== null,
    spentBalance: said ? isSpentBalanceDiagnostic(said.message) : false,
    reason: failure?.message === sourceText("error.agent.profileFailed") ? reasonOf(failure, redact) : null,
    providerLabelText: providerLabel(provider),
  };
}

function mediaInput(cause: unknown, provider: AgentProvider) {
  const failure = cause instanceof Error ? cause : null;
  const said = failure?.cause instanceof Error ? failure.cause : null;
  return {
    message: failure?.message ?? null,
    profileTimedOutMessage: sourceText("error.agent.profileTimedOut"),
    causeClassified: said ? classifyFailure(said) : "unknown",
    failureClassified: classifyFailure(failure),
    providerLabelText: providerLabel(provider),
  };
}

interface GenerationCase {
  readonly name: string;
  readonly cause: unknown;
  readonly provider: AgentProvider;
  readonly redact: Redact;
  readonly nativeExpected: boolean;
}

const profileFailed = sourceText("error.agent.profileFailed");

const generationCases: GenerationCase[] = [
  {
    name: "image-passthrough",
    cause: err(sourceText("error.workflow.modelImageUnsupported")),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "image-type-passthrough",
    cause: err(sourceText("error.workflow.modelImageType")),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "auth-via-cause",
    cause: err("boom", "401 unauthorized"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "auth-via-failure",
    cause: err("401 unauthorized"),
    provider: "claude",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "model-not-found",
    cause: err("boom", "model not found"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "rate-limit",
    cause: err("boom", "rate limit exceeded"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "network",
    cause: err("boom", "fetch failed"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "timeout",
    cause: err("boom", "request timed out"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "provider-unavailable",
    cause: err("boom", "service unavailable"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "profile-tool-use",
    cause: err(sourceText("error.agent.profileToolUse")),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "billing-refusal",
    cause: err(profileFailed, "insufficient funds"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "usage-limit-spent",
    cause: Object.assign(err(profileFailed, "insufficient balance"), {
      cause: codedError("insufficient balance", "usageLimitExceeded"),
    }),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "usage-limit-not-spent",
    cause: Object.assign(err(profileFailed, "weekly usage limit reached"), {
      cause: codedError("weekly usage limit reached", "usageLimitExceeded"),
    }),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "permission-with-reason",
    cause: err(profileFailed, "Error: permission denied for this file"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "permission-no-reason",
    cause: err("boom", "permission denied"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "content-blocked",
    cause: err(profileFailed, "content filtered by safety"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "context-too-long",
    cause: err("boom", "prompt is too long"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "invalid-request-with-reason",
    cause: err(profileFailed, "Error: bad request from provider"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "invalid-request-no-reason",
    cause: err("boom", "bad request"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "unknown-no-reason",
    cause: err("boom"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "unknown-with-reason",
    cause: err(profileFailed, "something odd happened"),
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "non-error-cause",
    cause: "string cause",
    provider: "codex",
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "nonascii-reason-fallback",
    cause: err(profileFailed, "Error: café refusal permission denied"),
    provider: "codex",
    redact: identity,
    nativeExpected: false,
  },
];

for (const entry of generationCases) {
  process.env.OPENBOT_WORKFLOW_ERRORS_DISABLED = "1";
  const expected = workflowGenerationError(entry.cause, entry.provider, entry.redact);
  delete process.env.OPENBOT_WORKFLOW_ERRORS_DISABLED;
  const native = workflowGenerationErrorNative(generationInput(entry.cause, entry.provider, entry.redact));
  record(
    `generation:${entry.name}`,
    workflowGenerationError(entry.cause, entry.provider, entry.redact) === expected &&
      (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

interface MediaCase {
  readonly name: string;
  readonly cause: unknown;
  readonly provider: AgentProvider;
  readonly nativeExpected: boolean;
}

const mediaCases: MediaCase[] = [
  {
    name: "profile-timed-out",
    cause: err(sourceText("error.agent.profileTimedOut")),
    provider: "codex",
    nativeExpected: true,
  },
  { name: "auth", cause: err("boom", "401 unauthorized"), provider: "codex", nativeExpected: true },
  { name: "timeout-to-failed", cause: err("boom", "request timed out"), provider: "codex", nativeExpected: true },
  { name: "unknown-to-failed", cause: err("boom"), provider: "codex", nativeExpected: true },
  { name: "non-error", cause: 42, provider: "claude", nativeExpected: true },
  {
    name: "nonascii-message-fallback",
    cause: err("café boom", "fetch failed"),
    provider: "codex",
    nativeExpected: false,
  },
];

for (const entry of mediaCases) {
  process.env.OPENBOT_WORKFLOW_ERRORS_DISABLED = "1";
  const expected = workflowMediaError(entry.cause, entry.provider);
  delete process.env.OPENBOT_WORKFLOW_ERRORS_DISABLED;
  const native = workflowMediaErrorNative(mediaInput(entry.cause, entry.provider));
  record(
    `media:${entry.name}`,
    workflowMediaError(entry.cause, entry.provider) === expected &&
      (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

interface AnswerCase {
  readonly name: string;
  readonly answer: string;
  readonly nativeExpected: boolean;
}

const answerCases: AnswerCase[] = [
  { name: "empty-answer", answer: "", nativeExpected: true },
  { name: "whitespace-answer", answer: "  \n\t ", nativeExpected: true },
  { name: "short-answer", answer: "a short answer", nativeExpected: true },
  { name: "collapsed-answer", answer: "a  b\n\n c   d", nativeExpected: true },
  { name: "exactly-500", answer: "x".repeat(500), nativeExpected: true },
  { name: "over-500", answer: "x".repeat(501), nativeExpected: true },
  { name: "long-answer", answer: "y".repeat(900), nativeExpected: true },
  { name: "nonascii-fallback", answer: "café answer", nativeExpected: false },
];

for (const entry of answerCases) {
  process.env.OPENBOT_WORKFLOW_ERRORS_DISABLED = "1";
  const expected = workflowMediaAnswerError(entry.answer);
  delete process.env.OPENBOT_WORKFLOW_ERRORS_DISABLED;
  const native = workflowMediaAnswerErrorNative(redactText(entry.answer));
  record(
    `answer:${entry.name}`,
    workflowMediaAnswerError(entry.answer) === expected &&
      (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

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
  throw new Error(`${report.failed} workflow error case(s) differ. See ${join(outDir, "report.json")}`);
}
