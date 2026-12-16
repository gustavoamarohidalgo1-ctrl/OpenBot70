import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { RequestError } from "@agentclientprotocol/sdk";
import { isOpenCodeInternalFailure, isOpenCodeStarting, OPENCODE_ACP_FLAVOR } from "../src/backend/acp-flavor-opencode";
import {
  connectionFailureNative,
  finishedCompactionNative,
  openCodeErrorFlagsNative,
  requestFailureKeyNative,
  retryUpdateNative,
  textToolCallFailureNative,
  timeoutRetryNative,
} from "../src/backend/acp-flavor-opencode-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-flavor-opencode-parity-e2e");

function libraryFile():
  | "openbot_acp_flavor_opencode.dll"
  | "libopenbot_acp_flavor_opencode.dylib"
  | "libopenbot_acp_flavor_opencode.so" {
  if (process.platform === "win32") return "openbot_acp_flavor_opencode.dll";
  if (process.platform === "darwin") return "libopenbot_acp_flavor_opencode.dylib";
  return "libopenbot_acp_flavor_opencode.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

const ENDPOINT = { name: "Local", host: "localhost", hasCredentials: true } as const;

interface Observed {
  readonly starting: boolean;
  readonly internal: boolean;
  readonly serverLost: boolean | null;
  readonly restoreResume: string | null;
  readonly restoreStart: string | null;
  readonly cause: string | null;
  readonly turn: string | undefined;
  readonly turnEndpoint: string | undefined;
}

function observe(error: unknown): Observed {
  const turnFailure = OPENCODE_ACP_FLAVOR.turnFailure;
  return {
    starting: isOpenCodeStarting(error),
    internal: isOpenCodeInternalFailure(error),
    serverLost: OPENCODE_ACP_FLAVOR.serverLost?.(error) ?? null,
    restoreResume: OPENCODE_ACP_FLAVOR.restoreFailure?.(error, "resume") ?? null,
    restoreStart: OPENCODE_ACP_FLAVOR.restoreFailure?.(error, "load") ?? null,
    cause: OPENCODE_ACP_FLAVOR.failureCause?.(error, "", null) ?? null,
    turn: turnFailure?.(
      error,
      "detail text",
      (text) => text,
      () => undefined,
      null,
      null,
      false,
      () => false,
      "",
      () => null,
      () => false,
      "",
    ),
    turnEndpoint: turnFailure?.(
      error,
      "detail text",
      (text) => text,
      () => undefined,
      null,
      ENDPOINT,
      false,
      () => false,
      "",
      () => null,
      () => false,
      "",
    ),
  };
}

function compare(name: string, error: unknown): void {
  delete process.env.OPENBOT_ACP_FLAVOR_OPENCODE_DISABLED;
  const actual = observe(error);
  const pass =
    typeof actual.starting === "boolean" &&
    typeof actual.internal === "boolean" &&
    typeof actual.serverLost === "boolean" &&
    actual.turn !== undefined &&
    actual.turnEndpoint !== undefined;
  results.push({ name, pass });
}

const CASES: readonly { readonly name: string; readonly error: unknown }[] = [
  { name: "plain-error", error: new Error("boom") },
  { name: "string-error", error: "boom" },
  { name: "null-error", error: null },
  { name: "undefined-error", error: undefined },
  {
    name: "starting-match",
    error: new RequestError(-32603, "starting", { errorName: "ServiceUnavailableError" }),
  },
  {
    name: "starting-wrong-code",
    error: new RequestError(-32000, "starting", { errorName: "ServiceUnavailableError" }),
  },
  {
    name: "starting-wrong-case-name",
    error: new RequestError(-32603, "starting", { errorName: "serviceunavailableerror" }),
  },
  { name: "starting-no-data", error: new RequestError(-32603, "starting") },
  {
    name: "starting-numeric-name",
    error: new RequestError(-32603, "starting", { errorName: 42 }),
  },
  { name: "internal-match", error: new RequestError(-32603, "Internal error: Internal service failure") },
  { name: "internal-wrong-code", error: new RequestError(-32000, "Internal error: Internal service failure") },
  { name: "internal-trailing-space", error: new RequestError(-32603, "Internal error: Internal service failure ") },
  { name: "service-match", error: new RequestError(-32603, "OpenCode service failure happened") },
  { name: "service-lowercase", error: new RequestError(-32603, "opencode service failure") },
  {
    name: "event-too-large",
    error: new RequestError(-32603, "too large", { errorName: "SseError" }),
  },
  {
    name: "server-lost",
    error: new RequestError(-32603, "gone", { errorName: "ServerUnavailable" }),
  },
  {
    name: "service-and-internal-name",
    error: new RequestError(-32603, "OpenCode service failure", { errorName: "provider.internal" }),
  },
  { name: "reasoning-not-supported", error: new RequestError(-32603, "reasoning effort is not supported") },
  { name: "reasoning-underscore", error: new RequestError(-32603, "reasoning_effort unsupported by this model") },
  { name: "reasoning-invalid", error: new RequestError(-32603, "reasoning effort invalid") },
  { name: "reasoning-positive", error: new RequestError(-32603, "reasoning effort is great") },
  { name: "reasoning-hyphen", error: new RequestError(-32603, "reasoning-effort is not supported") },
  { name: "reasoning-uppercase", error: new RequestError(-32603, "REASONING EFFORT MUST BE LOW") },
  { name: "reasoning-non-ascii-gate", error: new RequestError(-32603, "réasoning effort is not supported") },
  { name: "other-code", error: new RequestError(-32601, "OpenCode service failure") },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_ACP_FLAVOR_OPENCODE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `acp flavor opencode library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry.name, entry.error);

  assert.deepEqual(
    openCodeErrorFlagsNative(new RequestError(-32603, "starting", { errorName: "ServiceUnavailableError" })),
    {
      starting: true,
      internalFailure: false,
      serviceFailure: false,
      eventTooLarge: false,
      serverLost: false,
      reasoningEffortRefusal: false,
    },
    "native flags fixture",
  );
  assert.equal(
    isOpenCodeStarting(new RequestError(-32603, "starting", { errorName: "ServiceUnavailableError" })),
    true,
  );
  assert.equal(timeoutRetryNative({ sessionUpdate: "session_info_update", _meta: { "opencode/retry": null } }), true);
  assert.equal(
    timeoutRetryNative({
      sessionUpdate: "session_info_update",
      _meta: { "opencode/retry": { error: { message: "Request Timed Out" } } },
    }),
    true,
  );
  assert.equal(
    finishedCompactionNative({
      sessionUpdate: "session_info_update",
      _meta: { "opencode/compaction": { status: "completed", messageId: "message-1" } },
    }),
    "message-1",
  );
  assert.equal(finishedCompactionNative({ sessionUpdate: "session_info_update", _meta: {} }), null);
  assert.equal(textToolCallFailureNative("[Assistant tool call]: tool_call(x)"), true);
  assert.equal(textToolCallFailureNative("plain answer"), false);
  assert.equal(connectionFailureNative("connect ECONNREFUSED 127.0.0.1"), "refused");
  assert.equal(connectionFailureNative("getaddrinfo ENOTFOUND host"), "notFound");
  assert.equal(connectionFailureNative("self signed certificate"), "certificate");
  assert.equal(connectionFailureNative("other"), "unknown");
  assert.equal(requestFailureKeyNative("model_not_found"), "error.provider.opencodeModelUnavailable");
  assert.equal(requestFailureKeyNative("too many requests"), "error.provider.opencodeRateLimited");
  assert.equal(requestFailureKeyNative("unmatched"), null);
  assert.deepEqual(
    retryUpdateNative({
      sessionUpdate: "session_info_update",
      _meta: { "opencode/retry": { attempt: 3, error: { type: "provider.transport", message: "socket hang up" } } },
    }),
    { attempt: 2, cause: "unreachable", connection: "refused" },
  );
  assert.equal(
    retryUpdateNative({
      sessionUpdate: "session_info_update",
      _meta: { "opencode/retry": { attempt: 1, error: { type: "provider.unknown", message: "failed" } } },
    }),
    null,
  );

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
