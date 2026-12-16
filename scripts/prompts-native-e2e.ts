import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { AgentPromptQuestion, AgentPromptResolution } from "@openbot/contracts/ipc";
import { MCP_ELICITATION_DECISION_QUESTION_ID } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { decodeSharedLocationAnswer } from "@openbot/contracts/team-protocol/ui-block-location-v1";
import {
  UI_CONFIRM_ACTION_QUESTION_ID,
  UI_CONFIRM_EDIT_ACTION_ID,
  UI_LOCATION_FIELD_ID,
  type UiBlockResponse,
  uiBlockFallbackQuestions,
} from "@openbot/contracts/ui-blocks";
import { sourceText } from "@openbot/i18n/source";
import {
  apiKeyFormSpec,
  apiKeyPromptResult,
  browserTakeoverExpiredResult,
  browserTakeoverLateNotes,
  browserTakeoverReleasedResult,
  browserTakeoverResult,
  browserTakeoverWaitingResult,
  browserUserControlResult,
  codexAppNeedsAutoReview,
  declinedMcpElicitationText,
  detachedPromptResult,
  dynamicPromptResult,
  editedPreviewQuestions,
  elicitationFieldQuestions,
  elicitationValue,
  expiredPromptResult,
  lateAnswerText,
  locationFormSpec,
  locationPromptResult,
  mcpElicitationQuestions,
  mcpElicitationResult,
  mcpToolCallConsent,
  ownerCardWaitingResult,
  promptQuestions,
  promptQuestionsProblem,
  promptResolution,
  questionPromptText,
  secretElicitationField,
  type UiBlockPromptOutcome,
  uiBlockPromptResult,
  userMessagePromptResult,
  vaultLateAnswerText,
  vaultPromptResult,
  vaultRequestFormSpec,
} from "../src/backend/agent/prompts";
import * as promptsNative from "../src/backend/agent/prompts-native";
import {
  apiKeyFormSpecNative,
  apiKeyPromptResultNative,
  browserTakeoverExpiredResultNative,
  browserTakeoverLateNotesNative,
  browserTakeoverReleasedResultNative,
  browserTakeoverResultNative,
  browserTakeoverWaitingResultNative,
  browserUserControlResultNative,
  codexAppNeedsAutoReviewNative,
  declinedMcpElicitationTextNative,
  detachedPromptResultNative,
  dynamicPromptResultNative,
  elicitationFieldQuestionsNative,
  lateAnswerTextNative,
  locationFormSpecNative,
  mcpElicitationQuestionsNative,
  mcpElicitationResultNative,
  mcpToolCallConsentNative,
  ownerCardWaitingResultNative,
  promptQuestionsNative,
  promptQuestionsProblemNative,
  promptResolutionNative,
  questionPromptTextNative,
  secretElicitationFieldNative,
  vaultLateAnswerTextNative,
  vaultPromptResultNative,
  vaultRequestFormSpecNative,
} from "../src/backend/agent/prompts-native";
import type { SavedApiKey } from "../src/backend/agent-api-keys";
import type { BrowserToolArguments } from "../src/backend/browser-tools";
import type { DynamicToolResult } from "../src/backend/protocol";

function uiBlockPromptResultNative(outcome: UiBlockPromptOutcome): DynamicToolResult | undefined {
  const answered = outcome.status === "answered" ? outcome : null;
  function toolResult(text: string, success = true): DynamicToolResult {
    return { success, contentItems: [{ type: "inputText", text }] };
  }

  const result = promptsNative.callNative.decode("uiBlockPromptResultNative", {
    op: "uiBlockPromptResult",
    status: outcome.status,
    blockId: outcome.blockId,
    responseJson: answered ? JSON.stringify(answered.response) : null,
    responseActionId: answered ? answered.response.actionId : null,
    preview: answered?.preview ?? null,
    confirmEditActionId: UI_CONFIRM_EDIT_ACTION_ID,
  });
  return result && toolResult(result.text, result.success);
}

function expiredPromptResultNative(
  responseKind: "dynamic-tool" | "mcp-elicitation" | "user-input" | "ui-block",
):
  | DynamicToolResult
  | { answers: Record<string, never> }
  | { action: "cancel"; content: null; _meta: null }
  | undefined {
  const result = promptsNative.callNative.decode("expiredPromptResultNative", {
    op: "expiredPromptResult",
    responseKind,
  });
  if (!result) return undefined;
  if (result.kind === "cancel") return { action: "cancel", content: null, _meta: null };
  if (result.kind === "answers") return { answers: {} };
  return promptsNative.toolResult(result.text, result.success);
}
function elicitationValueNative(property: DynamicRecord | undefined, answers: readonly string[]) {
  const parsedNumber = promptsNative.parsedNumberFor(property ?? null, answers);
  if (parsedNumber === undefined) return undefined;
  const result = promptsNative.callNative.api.elicitationValue(
    promptsNative.elicitationPropertyField(property ?? null),
    [...answers],
    INPUT_LIMITS.promptOptionLabel,
    parsedNumber,
  );
  return result?.value;
}
function locationPromptResultNative(blockId: string, response: UiBlockResponse | null) {
  const answer = response?.values?.[UI_LOCATION_FIELD_ID];
  const text = typeof answer === "string" ? answer.trim() : "";
  const location = text ? decodeSharedLocationAnswer(text) : null;
  return promptsNative.textResultNative({
    op: "locationPromptResult",
    blockId,
    text,
    locationJson: location ? JSON.stringify(location) : null,
  });
}
const outDir = join(import.meta.dir, "..", ".openbot-build", "prompts-native-e2e");
mkdirSync(outDir, { recursive: true });

const results: Array<{ name: string; pass: boolean; nativeUsed: boolean }> = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function question(overrides: Partial<AgentPromptQuestion> = {}): AgentPromptQuestion {
  return { id: "q1", header: "Name", question: "Your name?", isSecret: false, options: null, ...overrides };
}

const problemCases: Array<{ name: string; questions: AgentPromptQuestion[] }> = [
  { name: "valid", questions: [question()] },
  { name: "empty", questions: [] },
  {
    name: "too-many",
    questions: Array.from({ length: INPUT_LIMITS.promptQuestions + 1 }, (_, i) => question({ id: `q${i}` })),
  },
  { name: "duplicate-id", questions: [question(), question()] },
  { name: "long-header", questions: [question({ header: "h".repeat(INPUT_LIMITS.promptHeader + 1) })] },
  { name: "empty-question", questions: [question({ question: "" })] },
  {
    name: "options-too-many",
    questions: [
      question({
        options: Array.from({ length: INPUT_LIMITS.promptOptions + 1 }, (_, i) => ({
          label: `o${i}`,
          description: "",
        })),
      }),
    ],
  },
  { name: "option-label-empty", questions: [question({ options: [{ label: "", description: "" }] })] },
  {
    name: "option-desc-long",
    questions: [
      question({ options: [{ label: "ok", description: "d".repeat(INPUT_LIMITS.promptOptionDescription + 1) }] }),
    ],
  },
  { name: "empty-id", questions: [question({ id: "" })] },
];

for (const entry of problemCases) {
  const expected = promptQuestionsProblem(entry.questions);
  const native = promptQuestionsProblemNative(entry.questions);
  const wired = promptQuestionsProblem(entry.questions);
  record(`problem:${entry.name}`, wired === expected && native === expected, native !== undefined);
}

const resolutionAnswered: AgentPromptResolution = {
  status: "answered",
  responses: {
    q1: { status: "answered", answers: ["Alice"] },
    q2: { status: "skipped" },
    q3: { status: "answered" },
  },
};

interface TextCase {
  readonly name: string;
  readonly questions: AgentPromptQuestion[];
  readonly resolution: AgentPromptResolution | null;
  readonly nativeExpected: boolean;
}

const textCases: TextCase[] = [
  {
    name: "no-resolution",
    questions: [question(), question({ id: "q2", header: "City", question: "Your city?" })],
    resolution: null,
    nativeExpected: true,
  },
  {
    name: "answered-mixed",
    questions: [
      question(),
      question({ id: "q2", header: "City", question: "Your city?" }),
      question({ id: "q3", header: "Secret", question: "Your code?", isSecret: true }),
    ],
    resolution: resolutionAnswered,
    nativeExpected: true,
  },
  {
    name: "fallback-nonascii",
    questions: [question({ question: "Votre café?" })],
    resolution: null,
    nativeExpected: false,
  },
];

for (const entry of textCases) {
  const expected = questionPromptText(entry.questions, entry.resolution);
  const native = questionPromptTextNative(entry.questions, entry.resolution);
  const wired = questionPromptText(entry.questions, entry.resolution);
  record(
    `text:${entry.name}`,
    wired === expected && (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

const resolutionQuestions = [
  question(),
  question({ id: "q2", header: "City", question: "Your city?" }),
  question({ id: "q3", header: "Secret", question: "Your code?", isSecret: true }),
];

interface ResolutionCase {
  readonly name: string;
  readonly answers: Record<string, string[]>;
}

const resolutionCases: ResolutionCase[] = [
  { name: "cancelled", answers: {} },
  { name: "mixed", answers: { q1: ["Alice"], q3: ["pw-value"] } },
];

for (const entry of resolutionCases) {
  const expected = promptResolution(resolutionQuestions, entry.answers);
  const native = promptResolutionNative(resolutionQuestions, entry.answers);
  const wired = promptResolution(resolutionQuestions, entry.answers);
  record(
    `resolution:${entry.name}`,
    JSON.stringify(wired) === JSON.stringify(expected) && JSON.stringify(native) === JSON.stringify(expected),
    native !== undefined,
  );
}

for (const entry of resolutionCases) {
  const expected = dynamicPromptResult(resolutionQuestions, entry.answers);
  const native = dynamicPromptResultNative(resolutionQuestions, entry.answers);
  const wired = dynamicPromptResult(resolutionQuestions, entry.answers);
  record(
    `dynamic:${entry.name}`,
    JSON.stringify(wired) === JSON.stringify(expected) && JSON.stringify(native) === JSON.stringify(expected),
    native !== undefined,
  );
}

const lateQuestions = [
  question({ question: "Line one\nLine two" }),
  question({ id: "q2", header: "City", question: "Your city?" }),
  question({ id: "q3", header: "Code", question: "Your code?" }),
];
const lateExpected = lateAnswerText(lateQuestions, { q1: ["alpha", "beta"], q3: ["gamma"] });
const lateNative = lateAnswerTextNative(lateQuestions, { q1: ["alpha", "beta"], q3: ["gamma"] });
const lateWired = lateAnswerText(lateQuestions, { q1: ["alpha", "beta"], q3: ["gamma"] });
record("late:quoted-multiline", lateWired === lateExpected && lateNative === lateExpected, lateNative !== undefined);

const vaultCases: Array<{ name: string; title: string; savedName: string | null }> = [
  { name: "saved", title: "My login", savedName: "saved-item" },
  { name: "null-saved", title: "My login", savedName: null },
  { name: "empty-title", title: "", savedName: "saved-item" },
  { name: "empty-saved", title: "My login", savedName: "" },
];

for (const entry of vaultCases) {
  const expected = vaultLateAnswerText(entry.title, entry.savedName);
  const native = vaultLateAnswerTextNative(entry.title, entry.savedName);
  const wired = vaultLateAnswerText(entry.title, entry.savedName);
  record(`vault:${entry.name}`, wired === expected && native === expected, native !== undefined);
}

const declinedCases: Array<{ name: string; params: unknown }> = [
  { name: "generic", params: {} },
  { name: "plugin-form", params: { mode: "form", serverName: "myplugin" } },
  { name: "computer-use-url", params: { mode: "url", serverName: "computer_use" } },
  {
    name: "codex-app-reconnect",
    params: {
      mode: "url",
      serverName: "codex_apps",
      _meta: { _codex_apps: { connector_auth_failure: { connector_name: "Mail" } } },
    },
  },
  { name: "codex-app-declined", params: { mode: "form", serverName: "codex_apps" } },
  { name: "openbot-prefix", params: { mode: "form", serverName: "openbot_myplugin" } },
];

for (const entry of declinedCases) {
  const expected = declinedMcpElicitationText(entry.params);
  const native = declinedMcpElicitationTextNative(entry.params);
  const wired = declinedMcpElicitationText(entry.params);
  record(`declined:${entry.name}`, wired === expected && native === expected, native !== undefined);
}

const secretCases: Array<{ name: string; id: string; property: DynamicRecord | undefined }> = [
  { name: "api-key-id", id: "api_key", property: undefined },
  { name: "title-token", id: "name", property: { title: "Access Token" } },
  { name: "format-password", id: "name", property: { format: "password" } },
  { name: "write-only", id: "name", property: { writeOnly: true } },
  { name: "plain", id: "username", property: { title: "User name" } },
  { name: "credential-title", id: "field", property: { title: "Credential ID" } },
];

for (const entry of secretCases) {
  const expected = secretElicitationField(entry.id, entry.property);
  const native = secretElicitationFieldNative(entry.id, entry.property);
  const wired = secretElicitationField(entry.id, entry.property);
  record(`secret:${entry.name}`, wired === expected && native === expected, native !== undefined);
}

const valueCases: Array<{
  name: string;
  property: DynamicRecord | undefined;
  answers: string[];
  nativeExpected: boolean;
}> = [
  { name: "no-property", property: undefined, answers: ["hello"], nativeExpected: true },
  { name: "boolean-yes", property: { type: "boolean" }, answers: ["Yes"], nativeExpected: true },
  { name: "boolean-no", property: { type: "boolean" }, answers: ["no"], nativeExpected: true },
  { name: "array", property: { type: "array" }, answers: ["a", "b"], nativeExpected: true },
  { name: "number-decimal", property: { type: "number" }, answers: ["3.5"], nativeExpected: true },
  { name: "number-invalid", property: { type: "number" }, answers: ["abc"], nativeExpected: false },
  { name: "integer", property: { type: "integer" }, answers: ["42"], nativeExpected: true },
  {
    name: "oneof-title-match",
    property: {
      oneOf: [
        { const: "a1", title: "Alpha" },
        { const: "b2", title: "Beta" },
      ],
    },
    answers: ["Alpha"],
    nativeExpected: true,
  },
  {
    name: "oneof-no-match",
    property: { oneOf: [{ const: "a1", title: "Alpha" }] },
    answers: ["Gamma"],
    nativeExpected: true,
  },
  { name: "enum-match", property: { enum: ["red", "blue"] }, answers: ["blue"], nativeExpected: true },
  { name: "enum-no-match", property: { enum: ["red", "blue"] }, answers: ["green"], nativeExpected: true },
  { name: "number-hex-gate", property: { type: "number" }, answers: ["0x10"], nativeExpected: false },
];

for (const entry of valueCases) {
  const expected = elicitationValue(entry.property, entry.answers);
  const native = elicitationValueNative(entry.property, entry.answers);
  const wired = elicitationValue(entry.property, entry.answers);
  record(
    `value:${entry.name}`,
    JSON.stringify(wired) === JSON.stringify(expected) &&
      (entry.nativeExpected ? JSON.stringify(native) === JSON.stringify(expected) : native === undefined),
    native !== undefined,
  );
}

interface QuestionsCase {
  readonly name: string;
  readonly params: unknown;
  readonly normalizeGeneratedIds: boolean;
}

const questionsCases: QuestionsCase[] = [
  {
    name: "full-defaults",
    params: {
      questions: [
        {
          id: "q1",
          header: "Name",
          question: "Your name?",
          detail: "  be brief  ",
          isSecret: true,
          options: [{ label: "Yes" }, { description: "details" }],
          multiSelect: true,
        },
        { id: "q2" },
      ],
    },
    normalizeGeneratedIds: false,
  },
  {
    name: "generated-id",
    params: { questions: [{ question: "No id here?" }] },
    normalizeGeneratedIds: true,
  },
  { name: "empty", params: { questions: [] }, normalizeGeneratedIds: false },
  { name: "not-array", params: { questions: "nope" }, normalizeGeneratedIds: false },
];

for (const entry of questionsCases) {
  const normalize = (built: AgentPromptQuestion[] | undefined) =>
    built?.map((item) => ({ ...item, id: entry.normalizeGeneratedIds ? "GENERATED" : item.id }));
  const expected = promptQuestions(entry.params);
  const native = promptQuestionsNative(entry.params);
  const wired = promptQuestions(entry.params);
  record(
    `questions:${entry.name}`,
    JSON.stringify(normalize(wired)) === JSON.stringify(normalize(expected)) &&
      JSON.stringify(normalize(native)) === JSON.stringify(normalize(expected)),
    native !== undefined,
  );
}

const consentCases: Array<{ name: string; params: unknown }> = [
  {
    name: "tool-call-form",
    params: { mode: "form", requestedSchema: { properties: {} }, _meta: { codex_approval_kind: "mcp_tool_call" } },
  },
  {
    name: "tool-call-openai-form",
    params: {
      mode: "openai/form",
      requestedSchema: { properties: {} },
      _meta: { codex_approval_kind: "mcp_tool_call" },
    },
  },
  {
    name: "nonempty-properties",
    params: {
      mode: "form",
      requestedSchema: { properties: { name: { type: "string" } } },
      _meta: { codex_approval_kind: "mcp_tool_call" },
    },
  },
  {
    name: "url-mode",
    params: { mode: "url", requestedSchema: { properties: {} }, _meta: { codex_approval_kind: "mcp_tool_call" } },
  },
  { name: "missing-kind", params: { mode: "form", requestedSchema: { properties: {} }, _meta: {} } },
];

for (const entry of consentCases) {
  const expected = mcpToolCallConsent(entry.params);
  const native = mcpToolCallConsentNative(entry.params);
  const wired = mcpToolCallConsent(entry.params);
  record(`consent:${entry.name}`, wired === expected && native === expected, native !== undefined);
}

const reviewCases: Array<{ name: string; item: unknown }> = [
  {
    name: "error-message-match",
    item: {
      type: "mcpToolCall",
      server: "codex_apps",
      status: "failed",
      error: { message: "Automatic approval review failed. Full access is required." },
    },
  },
  {
    name: "content-match",
    item: {
      type: "mcpToolCall",
      server: "codex_apps",
      status: "failed",
      result: { content: [{ type: "text", text: "AUTOMATIC APPROVAL REVIEW needs FULL ACCESS" }] },
    },
  },
  {
    name: "wrong-server",
    item: {
      type: "mcpToolCall",
      server: "other",
      status: "failed",
      error: { message: "automatic approval review full access" },
    },
  },
  {
    name: "not-failed",
    item: {
      type: "mcpToolCall",
      server: "codex_apps",
      status: "completed",
      error: { message: "automatic approval review full access" },
    },
  },
  {
    name: "missing-phrases",
    item: { type: "mcpToolCall", server: "codex_apps", status: "failed", error: { message: "other error" } },
  },
];

for (const entry of reviewCases) {
  const expected = codexAppNeedsAutoReview(entry.item);
  const native = codexAppNeedsAutoReviewNative(entry.item);
  const wired = codexAppNeedsAutoReview(entry.item);
  record(`review:${entry.name}`, wired === expected && native === expected, native !== undefined);
}

function checkObject(name: string, expected: unknown, native: unknown, wired: unknown): void {
  record(
    name,
    JSON.stringify(wired) === JSON.stringify(expected) && JSON.stringify(native) === JSON.stringify(expected),
    native !== undefined,
  );
}

const apiKeyCases: Array<{ name: string; saved: SavedApiKey | null }> = [
  { name: "saved-source", saved: { name: "Mail", path: "/vault/mail", source: "vault" } },
  { name: "saved-nosource", saved: { name: "Mail", path: "/vault/mail" } },
  { name: "skipped", saved: null },
];

for (const entry of apiKeyCases) {
  const expected = apiKeyPromptResult("b1", entry.saved);
  checkObject(
    `apikey:${entry.name}`,
    expected,
    apiKeyPromptResultNative("b1", entry.saved),
    apiKeyPromptResult("b1", entry.saved),
  );
}

const vaultResultCases: Array<{ name: string; saved: { id: string; kind: string; name: string } | null }> = [
  { name: "saved", saved: { id: "v1", kind: "login", name: "Mail login" } },
  { name: "skipped", saved: null },
];

for (const entry of vaultResultCases) {
  const expected = vaultPromptResult("b1", entry.saved);
  checkObject(
    `vault:${entry.name}`,
    expected,
    vaultPromptResultNative("b1", entry.saved),
    vaultPromptResult("b1", entry.saved),
  );
}

const locationCases: Array<{ name: string; response: UiBlockResponse | null }> = [
  {
    name: "decoded",
    response: {
      actionId: "a1",
      values: {
        [UI_LOCATION_FIELD_ID]: JSON.stringify({
          latitude: 52.1,
          longitude: 4.3,
          accuracyMeters: null,
          capturedAt: "2026-01-01T00:00:00.000Z",
        }),
      },
    },
  },
  { name: "place-text", response: { actionId: "a1", values: { [UI_LOCATION_FIELD_ID]: "Central Park" } } },
  { name: "declined-null", response: null },
  { name: "declined-empty", response: { actionId: "a1", values: {} } },
];

for (const entry of locationCases) {
  const expected = locationPromptResult("b1", entry.response);
  checkObject(
    `location:${entry.name}`,
    expected,
    locationPromptResultNative("b1", entry.response),
    locationPromptResult("b1", entry.response),
  );
}

const lateNotesCases: Array<{
  name: string;
  args: [string | undefined, string | undefined, boolean, string | undefined, boolean, boolean];
}> = [
  { name: "empty", args: [undefined, undefined, false, undefined, false, false] },
  { name: "vault", args: ["vault note", undefined, false, undefined, false, false] },
  { name: "signin-missing", args: [undefined, undefined, true, undefined, false, false] },
  { name: "secure-failed-empty", args: [undefined, undefined, false, "", false, false] },
  { name: "secure-failed-text", args: [undefined, undefined, false, "timeout detail", true, false] },
  { name: "unchecked", args: [undefined, "skipped note", false, undefined, true, true] },
];

for (const entry of lateNotesCases) {
  const expected = browserTakeoverLateNotes(...entry.args);
  const native = browserTakeoverLateNotesNative(...entry.args);
  const wired = browserTakeoverLateNotes(...entry.args);
  record(`latenotes:${entry.name}`, wired === expected && native === expected, native !== undefined);
}

const takeoverCases: Array<{
  name: string;
  args: [
    "complete" | "cancel",
    string | undefined,
    string | undefined,
    boolean,
    boolean,
    string | undefined,
    boolean,
    boolean,
  ];
}> = [
  { name: "complete-plain", args: ["complete", undefined, undefined, false, false, undefined, false, false] },
  {
    name: "complete-signin-vault",
    args: ["complete", "vault filled", undefined, true, false, undefined, false, false],
  },
  { name: "cancel-user", args: ["cancel", undefined, undefined, false, true, undefined, false, false] },
  { name: "cancel-plain-reloaded", args: ["cancel", undefined, undefined, false, false, undefined, true, false] },
];

for (const entry of takeoverCases) {
  const expected = browserTakeoverResult(...entry.args);
  checkObject(
    `takeover:${entry.name}`,
    expected,
    browserTakeoverResultNative(...entry.args),
    browserTakeoverResult(...entry.args),
  );
}
const waitingExpected = browserTakeoverWaitingResult("snapshot", "tab-9");
const ownerExpected = ownerCardWaitingResult("snapshot");
const releasedExpected = browserTakeoverReleasedResult("snapshot", "tab-9");
const expiredExpected = browserTakeoverExpiredResult();
const userControlExpected = browserUserControlResult();
checkObject(
  "waiting:takeover",
  waitingExpected,
  browserTakeoverWaitingResultNative("snapshot", "tab-9"),
  browserTakeoverWaitingResult("snapshot", "tab-9"),
);
checkObject(
  "waiting:owner",
  ownerExpected,
  ownerCardWaitingResultNative("snapshot"),
  ownerCardWaitingResult("snapshot"),
);
checkObject(
  "waiting:released",
  releasedExpected,
  browserTakeoverReleasedResultNative("snapshot", "tab-9"),
  browserTakeoverReleasedResult("snapshot", "tab-9"),
);
checkObject("waiting:expired", expiredExpected, browserTakeoverExpiredResultNative(), browserTakeoverExpiredResult());
checkObject("waiting:user-control", userControlExpected, browserUserControlResultNative(), browserUserControlResult());

type VaultArgs = BrowserToolArguments<"request_vault_item">;

function vaultArgs(overrides: Partial<VaultArgs> = {}): VaultArgs {
  return { kind: "login", title: "Vault", ...overrides };
}

const misplacedVaultArgs = vaultArgs({ title: "T" });
Object.assign(misplacedVaultArgs, { password: "secret1" });

const specCases: Array<{ name: string; run: (native: boolean) => unknown }> = [
  {
    name: "apikey-vault-scope",
    run: (native) =>
      native
        ? apiKeyFormSpecNative({
            name: "Mail key",
            title: "Connect Mail",
            placeholder: "key-value",
            submit: "Save",
            vault: true,
          })
        : apiKeyFormSpec({
            name: "Mail key",
            title: "Connect Mail",
            placeholder: "key-value",
            submit: "Save",
            vault: true,
          }),
  },
  {
    name: "apikey-plain",
    run: (native) =>
      native
        ? apiKeyFormSpecNative({ name: "Mail key", title: "Connect Mail" })
        : apiKeyFormSpec({ name: "Mail key", title: "Connect Mail" }),
  },
  {
    name: "location",
    run: (native) => (native ? locationFormSpecNative("Choose a place") : locationFormSpec("Choose a place")),
  },
  {
    name: "vault-login-prefill",
    run: (native) =>
      native
        ? vaultRequestFormSpecNative(vaultArgs({ website: "example.com", username: " user " }))
        : vaultRequestFormSpec(vaultArgs({ website: "example.com", username: " user " })),
  },
  {
    name: "vault-card-expiry",
    run: (native) =>
      native
        ? vaultRequestFormSpecNative(
            vaultArgs({ kind: "card", title: "Card", label: "Mine", expMonth: 12, expYear: 2030 }),
          )
        : vaultRequestFormSpec(vaultArgs({ kind: "card", title: "Card", label: "Mine", expMonth: 12, expYear: 2030 })),
  },
  {
    name: "vault-misplaced",
    run: (native) =>
      native ? vaultRequestFormSpecNative(misplacedVaultArgs) : vaultRequestFormSpec(misplacedVaultArgs),
  },
  {
    name: "vault-expiry-pair",
    run: (native) =>
      native
        ? vaultRequestFormSpecNative(vaultArgs({ kind: "card", title: "Card", expMonth: 12 }))
        : vaultRequestFormSpec(vaultArgs({ kind: "card", title: "Card", expMonth: 12 })),
  },
  {
    name: "vault-contact-empty",
    run: (native) =>
      native
        ? vaultRequestFormSpecNative(vaultArgs({ kind: "contact", title: "Contact" }))
        : vaultRequestFormSpec(vaultArgs({ kind: "contact", title: "Contact" })),
  },
];

for (const entry of specCases) {
  const expected = entry.run(false);
  const native = entry.run(true);
  const wired = entry.run(true);
  record(
    `spec:${entry.name}`,
    JSON.stringify(wired) === JSON.stringify(expected) && JSON.stringify(native) === JSON.stringify(expected),
    native !== undefined,
  );
}

const fieldQuestionCases: Array<{ name: string; params: unknown; subject: string }> = [
  {
    name: "mixed-properties",
    params: {
      message: "  Need details  ",
      requestedSchema: {
        properties: {
          name: { type: "string", title: "Your name" },
          agree: { type: "boolean", title: "Agree?" },
          color: {
            enum: ["red", "blue", "green", "yellow", "purple", "orange", "pink", "brown", "black", "white", "gray"],
          },
          token: { type: "password", title: "Access token" },
        },
      },
    },
    subject: "Plugin",
  },
  {
    name: "detail-first-and-skipped-entry",
    params: {
      message: "General message",
      requestedSchema: {
        properties: {
          first: { description: "Desc one", title: "First" },
          bad: "nope",
          second: { description: "Desc two", title: "Second" },
        },
      },
    },
    subject: "Plugin",
  },
];

for (const entry of fieldQuestionCases) {
  const expected = elicitationFieldQuestions(entry.params, entry.subject);
  const native = elicitationFieldQuestionsNative(entry.params, entry.subject);
  const wired = elicitationFieldQuestions(entry.params, entry.subject);
  record(
    `fieldq:${entry.name}`,
    JSON.stringify(wired) === JSON.stringify(expected) && JSON.stringify(native) === JSON.stringify(expected),
    native !== undefined,
  );
}

const elicitationResultCases: Array<{ name: string; params: unknown; answers: Record<string, string[]> }> = [
  {
    name: "url-accept",
    params: { mode: "url" },
    answers: { [MCP_ELICITATION_DECISION_QUESTION_ID]: [sourceText("status.provider.confirmContinue")] },
  },
  {
    name: "url-decline",
    params: { mode: "url" },
    answers: { [MCP_ELICITATION_DECISION_QUESTION_ID]: [sourceText("status.agent.mcpSignInPageDecline")] },
  },
  { name: "url-cancel", params: { mode: "url" }, answers: { [MCP_ELICITATION_DECISION_QUESTION_ID]: ["other"] } },
  {
    name: "field-accept",
    params: {
      requestedSchema: {
        properties: { agree: { type: "boolean" }, count: { type: "number" } },
        required: ["agree", "count"],
      },
    },
    answers: { agree: ["yes"], count: ["42"] },
  },
  {
    name: "field-decline-missing-required",
    params: {
      requestedSchema: {
        properties: { agree: { type: "boolean" }, count: { type: "number" } },
        required: ["agree", "count"],
      },
    },
    answers: { agree: ["yes"] },
  },
  {
    name: "consent-once",
    params: { mode: "form", requestedSchema: { properties: {} } },
    answers: { [MCP_ELICITATION_DECISION_QUESTION_ID]: ["Allow once"] },
  },
  {
    name: "consent-always",
    params: { mode: "form", requestedSchema: { properties: {} }, _meta: { persist: ["always"] } },
    answers: { [MCP_ELICITATION_DECISION_QUESTION_ID]: ["Always allow"] },
  },
  {
    name: "consent-always-nopersist",
    params: { mode: "form", requestedSchema: { properties: {} } },
    answers: { [MCP_ELICITATION_DECISION_QUESTION_ID]: ["Always allow"] },
  },
  {
    name: "consent-decline",
    params: { mode: "form", requestedSchema: { properties: {} } },
    answers: { [MCP_ELICITATION_DECISION_QUESTION_ID]: ["Don't allow"] },
  },
];

for (const entry of elicitationResultCases) {
  const expected = mcpElicitationResult(entry.params, entry.answers);
  const native = mcpElicitationResultNative(entry.params, entry.answers);
  const wired = mcpElicitationResult(entry.params, entry.answers);
  record(
    `elicitation:${entry.name}`,
    JSON.stringify(wired) === JSON.stringify(expected) && JSON.stringify(native) === JSON.stringify(expected),
    native !== undefined,
  );
}

const confirmSpec: Parameters<typeof editedPreviewQuestions>[1] = {
  type: "confirm",
  title: "Delete file?",
  actions: [
    { id: "delete", label: "Delete" },
    { id: "edit", label: "Edit preview" },
  ],
};
const previewExpected = uiBlockFallbackQuestions({ ...confirmSpec, preview: "draft body" });
const previewNative = promptsNative.callNative.api.editedPreviewQuestions(
  "draft body",
  UI_CONFIRM_ACTION_QUESTION_ID,
  uiBlockFallbackQuestions(confirmSpec),
);
const previewWired = editedPreviewQuestions([], confirmSpec, "draft body");
record(
  "preview:confirm-append",
  isDeepStrictEqual(previewWired, previewExpected) && isDeepStrictEqual(previewNative, previewExpected),
  previewNative !== undefined,
);

const elicitationQuestionCases: Array<{ name: string; params: unknown }> = [
  {
    name: "consent-with-always",
    params: {
      mode: "form",
      requestedSchema: { properties: {} },
      message: "  Allow access?  ",
      _meta: { persist: ["always"] },
    },
  },
  {
    name: "consent-no-message",
    params: { mode: "form", requestedSchema: { properties: {} }, message: "   " },
  },
  {
    name: "signin-valid",
    params: {
      mode: "url",
      serverName: "myplugin",
      url: "https://example.com/login?next=/a(b)",
      message: "Please sign in",
    },
  },
  {
    name: "signin-http-invalid",
    params: { mode: "url", serverName: "myplugin", url: "http://example.com/login" },
  },
  {
    name: "signin-codex-apps",
    params: { mode: "url", serverName: "codex_apps", url: "https://example.com/login" },
  },
  {
    name: "form-fields-branch",
    params: {
      requestedSchema: {
        properties: {
          name: { type: "string", title: "Your name" },
          agree: { type: "boolean", title: "Agree?" },
        },
      },
    },
  },
  { name: "invalid-mode", params: { mode: "weird", requestedSchema: { properties: {} } } },
  { name: "missing-schema", params: { mode: "form" } },
];

for (const entry of elicitationQuestionCases) {
  const expected = mcpElicitationQuestions(entry.params);
  const native = mcpElicitationQuestionsNative(entry.params);
  const wired = mcpElicitationQuestions(entry.params);
  record(
    `elicitationq:${entry.name}`,
    JSON.stringify(wired) === JSON.stringify(expected) && JSON.stringify(native) === JSON.stringify(expected),
    native !== undefined,
  );
}

const outcomeKinds = ["dynamic-tool", "mcp-elicitation", "user-input", "ui-block"] as const;

for (const kind of outcomeKinds) {
  const detachedExpected = detachedPromptResult(kind);
  const expiredExpected = expiredPromptResult(kind);
  const detachedNative = detachedPromptResultNative(kind);
  const expiredNative = expiredPromptResultNative(kind);
  record(
    `detached:${kind}`,
    JSON.stringify(detachedPromptResult(kind)) === JSON.stringify(detachedExpected) &&
      JSON.stringify(detachedNative) === JSON.stringify(detachedExpected),
    detachedNative !== undefined,
  );
  record(
    `expired:${kind}`,
    JSON.stringify(expiredPromptResult(kind)) === JSON.stringify(expiredExpected) &&
      JSON.stringify(expiredNative) === JSON.stringify(expiredExpected),
    expiredNative !== undefined,
  );
}

const userMessageCases: Array<{
  name: string;
  kind: "dynamic-tool" | "user-input" | "ui-block";
  blockId: string | undefined;
  note: boolean;
}> = [
  { name: "user-note", kind: "user-input", blockId: undefined, note: true },
  { name: "user-no-note", kind: "user-input", blockId: undefined, note: false },
  { name: "tool-block", kind: "dynamic-tool", blockId: "b1", note: false },
  { name: "ui-block-noblock", kind: "ui-block", blockId: undefined, note: false },
];

const userMessageNote =
  "The user wrote a new message in this chat instead of answering. Follow that message. If it is not in your input, end your turn: it starts next. Ask again only if you still need the answer.";
for (const entry of userMessageCases) {
  const result = promptsNative.callNative.api.userMessagePromptResult(entry.kind, entry.blockId ?? null, entry.note);
  const native =
    result?.kind === "tool"
      ? promptsNative.toolResult(result.text, result.success)
      : result?.kind === "answers-note"
        ? { answers: {}, note: result.text }
        : result?.kind === "answers"
          ? { answers: {} }
          : undefined;
  const expected =
    entry.kind === "user-input"
      ? { answers: {}, note: entry.note ? userMessageNote : undefined }
      : {
          success: true,
          contentItems: [
            {
              type: "inputText",
              text: JSON.stringify({ status: "skipped", blockId: entry.blockId, next: userMessageNote }),
            },
          ],
        };
  checkObject(
    `usermsg:${entry.name}`,
    expected,
    native,
    userMessagePromptResult(entry.kind, entry.blockId, entry.note),
  );
}

const uiBlockCases: Array<{ name: string; outcome: Parameters<typeof uiBlockPromptResult>[0] }> = [
  {
    name: "answered-plain",
    outcome: { status: "answered", blockId: "b1", response: { actionId: "delete", values: { q1: "x" } } },
  },
  {
    name: "answered-preview",
    outcome: { status: "answered", blockId: "b1", response: { actionId: "delete" }, preview: "edited text" },
  },
  {
    name: "answered-edit-action",
    outcome: { status: "answered", blockId: "b1", response: { actionId: UI_CONFIRM_EDIT_ACTION_ID } },
  },
  { name: "expired", outcome: { status: "expired", blockId: "b1" } },
  { name: "skipped", outcome: { status: "skipped", blockId: "b1" } },
];

for (const entry of uiBlockCases) {
  const expected = uiBlockPromptResult(entry.outcome);
  checkObject(
    `uiblock:${entry.name}`,
    expected,
    uiBlockPromptResultNative(entry.outcome),
    uiBlockPromptResult(entry.outcome),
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
  throw new Error(`${report.failed} prompt case(s) differ. See ${join(outDir, "report.json")}`);
}
