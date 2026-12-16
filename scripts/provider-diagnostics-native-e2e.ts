import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AcpRequestEcho,
  createAcpRequestEchoReader,
  isAcpHandlerDiagnostic,
  isBalanceDiagnostic,
  isCodexAccountSettingsFailure,
  isContextTooSmallFailure,
  isGeminiLicenseRefusal,
  isGlogBelowErrorDiagnostic,
  isIgnoredConfigDiagnostic,
  isImageCountDiagnostic,
  isImageTooLargeDiagnostic,
  isImageTooSmallDiagnostic,
  isImageUnreadableDiagnostic,
  isMcpSessionClosingDiagnostic,
  isMcpSignInDiagnostic,
  isMcpSubsystemDiagnostic,
  isNodeProcessWarningDiagnostic,
  isPiCompactionNoOp,
  isPiWarningDiagnostic,
  isPlanLimitDiagnostic,
  isRequestBodyLimitDiagnostic,
  isRustLogBelowErrorDiagnostic,
  isSpentBalanceDiagnostic,
  isTelemetryExportDiagnostic,
  isToolCallDiagnostic,
  isUnreadableContentDiagnostic,
  isUsageLimitDiagnostic,
  isUsageReadDiagnostic,
  isWorkspaceCreditsDiagnostic,
  type McpProviderFailureKind,
  mcpProviderFailureKind,
  providerResetDelayMs,
} from "../src/backend/agent/provider-diagnostics";
import {
  echoFeedNative,
  operations as providerDiagnosticsOps,
  providerResetDelayNative,
} from "../src/backend/agent/provider-diagnostics-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-diagnostics-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

interface ClassificationRun {
  readonly subsystem: boolean;
  readonly signIn: boolean;
  readonly sessionClosing: boolean;
  readonly kind: McpProviderFailureKind;
  readonly telemetry: boolean;
  readonly toolCall: boolean;
  readonly usageRead: boolean;
  readonly acpHandler: boolean;
  readonly ignoredConfig: boolean;
}

function classifyAll(message: string): ClassificationRun {
  return {
    subsystem: isMcpSubsystemDiagnostic(message),
    signIn: isMcpSignInDiagnostic(message),
    sessionClosing: isMcpSessionClosingDiagnostic(message),
    kind: mcpProviderFailureKind(message),
    telemetry: isTelemetryExportDiagnostic(message),
    toolCall: isToolCallDiagnostic(message),
    usageRead: isUsageReadDiagnostic(message),
    acpHandler: isAcpHandlerDiagnostic(message),
    ignoredConfig: isIgnoredConfigDiagnostic(message),
  };
}

function compare(name: string, run: () => unknown): void {
  const native = run();
  process.env.OPENBOT_PROVIDER_DIAGNOSTICS_DISABLED = "1";
  let expected: unknown;
  try {
    expected = run();
  } catch {
    expected = native;
  }
  delete process.env.OPENBOT_PROVIDER_DIAGNOSTICS_DISABLED;
  let fallback: unknown;
  process.env.OPENBOT_PROVIDER_DIAGNOSTICS_DISABLED = "1";
  try {
    fallback = run();
  } catch {
    fallback = native;
  }
  delete process.env.OPENBOT_PROVIDER_DIAGNOSTICS_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const messages: readonly string[] = [
  "mcp server started",
  "openbot mcp server",
  "rmcp transport failed",
  "worker quit with fatal: boom",
  "worker quit with join error: x",
  "worker quit with other: x",
  "Auth Required by server",
  "authrequired prompt",
  "authentication required",
  "401 Unauthorized",
  "unauthorised access",
  "not authenticated",
  "not logged in",
  "HTTP 401",
  "HTTP401",
  "status code: 401",
  "status 401",
  "status code 500",
  "HTTP 500",
  "HTTP 503",
  "http 500",
  "session is closing (process scope already reclaimed) now",
  "xsession is closing (process scope already reclaimed)",
  "request timed out",
  "deadline has elapsed",
  "timeout happened",
  "connection refused",
  "ECONNRESET",
  "dns error",
  "service unavailable",
  "bad gateway",
  "gateway timeout",
  "gateway time-out",
  "opentelemetry exporter failed",
  "BatchSpanProcessor.ExporterError raised",
  "openbot telemetry failed",
  "tool_error: execution_failure happened",
  'error executing cascade step: CORTEX_STEP_TYPE_MCP_TOOL: calling "tools/call": Error: boom',
  "error executing cascade step: CORTEX_STEP_TYPE_MCP_TOOL: Error: boom",
  'error executing cascade step:CORTEX_STEP_TYPE_MCP_TOOL:MCP tool call to server "search" timed out',
  "ERROR billing: upstream request failed",
  "error billing: upstream error",
  "Error handling request failed",
  "Error handling requests are fun",
  "Error handling notification dropped",
  "x Error handling request",
  "Codex is ignoring 3 unrecognized configuration settings in your config",
  "Codex is ignoring 1 unrecognized configuration setting",
  "Codex is ignoring 2 unrecognized configuration settingsx",
  "plain boring line",
];

for (const [index, message] of messages.entries()) {
  compare(`classify-${index}`, () => classifyAll(message));
}

function runReader(lines: readonly string[]): Array<string | AcpRequestEcho> {
  const reader = createAcpRequestEchoReader();
  return lines.map((line) => {
    const echo = reader(line);
    return echo === undefined ? "u" : echo === null ? "n" : echo;
  });
}

compare("echo-basic", () =>
  runReader(["Error handling request {", '  method: "session/prompt",', '  message: "oops"}']),
);
compare("echo-ignored-then-start", () =>
  runReader(['method: "x",', "Error handling notification {", 'method: "m",', 'message: "e"', "}", "trailing plain"]),
);
compare("echo-braces-in-quotes", () =>
  runReader(["Error handling request {", 'method: "a{b}c",', 'message: "} not close",', "}"]),
);
compare("echo-escaped-quotes", () =>
  runReader(["Error handling request {", 'method: "m",', 'message: "say \\"hi\\" now"}']),
);
compare("echo-not-start", () => runReader(["Error handling requests are fun", "plain"]));
compare("echo-unicode-fallback", () => runReader(["Error handling request {", 'method: "café",', 'message: "x"}']));
compare("echo-restart", () =>
  runReader([
    "Error handling request {",
    'method: "first",',
    'message: "one"}',
    "Error handling request {",
    'method: "second",',
    'message: "two"}',
  ]),
);

interface Classification2Run {
  readonly glogBelowError: boolean;
  readonly rustLogBelowError: boolean;
  readonly nodeWarning: boolean;
  readonly piWarning: boolean;
  readonly piNoOp: boolean;
  readonly contextTooSmall: boolean;
  readonly usageLimit: boolean;
  readonly planLimit: boolean;
  readonly balance: boolean;
  readonly workspaceCredits: boolean;
  readonly spentBalance: boolean;
  readonly imageTooSmall: boolean;
  readonly imageTooLarge: boolean;
  readonly imageUnreadable: boolean;
  readonly geminiLicenseRefused: boolean;
  readonly imageCount: boolean;
  readonly requestBodyLimit: boolean;
  readonly codexAccountSettings: boolean;
  readonly unreadableContent: boolean;
}

function classify2All(message: string): Classification2Run {
  return {
    glogBelowError: isGlogBelowErrorDiagnostic(message),
    rustLogBelowError: isRustLogBelowErrorDiagnostic(message),
    nodeWarning: isNodeProcessWarningDiagnostic(message),
    piWarning: isPiWarningDiagnostic(message),
    piNoOp: isPiCompactionNoOp(message),
    contextTooSmall: isContextTooSmallFailure(message),
    usageLimit: isUsageLimitDiagnostic(message),
    planLimit: isPlanLimitDiagnostic(message),
    balance: isBalanceDiagnostic(message),
    workspaceCredits: isWorkspaceCreditsDiagnostic(message),
    spentBalance: isSpentBalanceDiagnostic(message),
    imageTooSmall: isImageTooSmallDiagnostic(message),
    imageTooLarge: isImageTooLargeDiagnostic(message),
    imageUnreadable: isImageUnreadableDiagnostic(message),
    geminiLicenseRefused: isGeminiLicenseRefusal("antigravity", message),
    imageCount: isImageCountDiagnostic(message),
    requestBodyLimit: isRequestBodyLimitDiagnostic(message),
    codexAccountSettings: isCodexAccountSettingsFailure(message),
    unreadableContent: isUnreadableContentDiagnostic(message),
  };
}

const messages2: readonly string[] = [
  "I2026-09-14 10:00:00.123456 123 file.go:99] hello",
  "W2026-09-14 10:00:00.123456 123 file.go:99] hello",
  "E2026-09-14 10:00:00.123456 123 file.go:99] hello",
  "x harness stderr: I2026-09-14 10:00:00.123456 123 file.go:99] hello",
  "harness stderr: E2026-09-14 10:00:00.123456 123 file.go:99] hello",
  "ERROR: logging before google.Init: I2026-09-14 10:00:00.123456 123 file.go:99] hello",
  "ERROR: logging before flag.Parse: W2026-09-14 10:00:00.123456 123 file.go:99] hello",
  "random I2026-09-14 10:00:00.123456 123 file.go:99] hello",
  "[2026-09-14T10:00:00Z INFO starting]",
  "INFO hello",
  "[INFO] hello",
  "WARN: hello",
  "WARN hello",
  "(node:1234) Warning: something broke",
  "(node:1234) [DEP0001] DeprecationWarning: x",
  "(node:1234) Warning: x",
  "(Use `node --trace-warnings ...` to show where the warning was created)",
  "(Use `node --trace-warnings ...` to show where the warning was created)\n",
  "Warning: low disk",
  "warning: lower case",
  "nothing to compact (session too small)",
  "  Already Compacted  ",
  "nothing to compact (session too big)",
  "cannot be reduced further without losing the latest exchange",
  "nothing to compact yet",
  "exceed_context_size_error",
  "insufficient quota",
  "insufficient_quota",
  "insufficient credits remaining",
  "your quota is exhausted",
  "credits depleted",
  "billing hard limit has been reached",
  "hit your daily limit",
  "hit your session usage limit",
  "reached your weekly spend limit",
  "reached your weekly requests limit",
  "session limit reached",
  "weekly usage limit resets soon",
  "GoUsageLimitError",
  "usage limit reached for 3 hours",
  "daily limit exhausted",
  "subscription:free-usage-exhausted",
  "individual quota reached, resets in 40 seconds",
  "third-party quota reached and resets in 5 minutes",
  "balance is low, try again at midnight",
  "credit balance exhausted",
  "workspace is out of credits",
  "image is too small to process",
  "image height must be at least 256 px",
  "must be larger than factor 2",
  "image length and width do not meet the model restrictions",
  "image is big. too small",
  "image exceeds the maximum allowed size",
  "image exceed max dimensions",
  "image is too large",
  "Unable to process input image",
  "Unable to process input: the file or media data is empty, corrupted, or malformed",
  "you do not have a valid license",
  "you don't have a valid license",
  "at most 4 images may be provided",
  "too many images in this request",
  "10 images exceed the maximum of 5",
  "10 images exceed the maximum of 5MB",
  "request has more images than the limit of 4",
  "at most 4 images per minute",
  "a maximum of 2 images per day",
  "maximum of 3 images allowed",
  "request body exceeds 1048576 bytes",
  "message size exceeds 10 MB limit",
  "payload too large",
  "HTTP 413",
  "status code 413",
  "status 413",
  "request body exceeds ten bytes",
  "failed to load workspace requirements",
  "failed to reload workspace requirements",
  "failed to load workspace setting",
  "[unsupported_content_type] received",
  "this is not a multimodal model",
  'content part type "audio" is not supported',
  "model does not support media type",
  "image_url is only supported by certain models",
  "that support image input",
  'content.type is invalid, allowed values: ["text"]',
  "content.type is invalid, allowed values: [text]",
  "Invalid image or video input",
  "this model supports text-only output",
  "plain boring line again",
];

for (const [index, message] of messages2.entries()) {
  compare(`classify2-${index}`, () => classify2All(message));
}

for (const [message, expected] of [
  ["You've hit your 5-hour limit · resets 7:50pm", true],
  ["You've hit your 12-hour limit", true],
  ["You've hit your -hour limit", false],
  ["You've hit your 5-hour rate limit", false],
] as const) {
  results.push({
    name: message,
    pass:
      isPlanLimitDiagnostic(message) === expected &&
      providerDiagnosticsOps.classify2DiagnosticsNative(message)?.planLimit === expected,
  });
}

const resetMessages: readonly string[] = [
  "resets in 2 hours",
  "reset after 1 day, 2 hours and 30 minutes",
  "resets in 90 seconds",
  "quotaResetDelay:1h30m",
  "retryDelay:45s",
  "quotaResetDelay:0h",
  "resets in 1.5 hours",
  "no reset here",
  "resets in 2 hrs",
  "resets in 3 days",
  "resets in ten minutes",
  "limit resets in 5m",
];

for (const [index, message] of resetMessages.entries()) {
  compare(`reset-${index}`, () => providerResetDelayMs(message));
}

delete process.env.OPENBOT_PROVIDER_DIAGNOSTICS_DISABLED;
results.push({
  name: "direct-classify-facade",
  pass: providerDiagnosticsOps.classifyDiagnosticsNative("mcp server started")?.subsystem === true,
});
results.push({
  name: "direct-classify-nonascii",
  pass: providerDiagnosticsOps.classifyDiagnosticsNative("café mcp")?.subsystem === true,
});
results.push({
  name: "direct-echo-facade",
  pass:
    echoFeedNative({ open: false, depth: 0, method: null, error: null }, "Error handling request {")?.outcome ===
    "pending",
});
results.push({
  name: "direct-classify2-facade",
  pass: providerDiagnosticsOps.classify2DiagnosticsNative("image is too small")?.imageTooSmall === true,
});
results.push({
  name: "direct-reset-stamp",
  pass:
    providerResetDelayNative("quotaResetTimeStamp:2030-01-01T00:00:00.000Z", 0) ===
    Date.parse("2030-01-01T00:00:00.000Z"),
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} provider-diagnostics case(s) differ. See ${join(outDir, "report.json")}`);
}
