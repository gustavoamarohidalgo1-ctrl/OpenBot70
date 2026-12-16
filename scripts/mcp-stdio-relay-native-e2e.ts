import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  CallToolResultSchema,
  isJSONRPCErrorResponse,
  isJSONRPCResultResponse,
  type JSONRPCErrorResponse,
  type JSONRPCRequest,
  type JSONRPCResultResponse,
} from "@modelcontextprotocol/sdk/types.js";
import { sourceText } from "@openbot/i18n/source";
import { boundedError } from "../src/backend/mcp-probe";
import type { RelayedMcpToolOutcome } from "../src/backend/mcp-stdio-relay";
import { handshakeClientNative, relayOutcomeNative } from "../src/backend/mcp-stdio-relay-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mcp-stdio-relay-native-e2e");

function libraryFile():
  | "openbot_mcp_stdio_relay.dll"
  | "libopenbot_mcp_stdio_relay.dylib"
  | "libopenbot_mcp_stdio_relay.so" {
  if (process.platform === "win32") return "openbot_mcp_stdio_relay.dll";
  if (process.platform === "darwin") return "libopenbot_mcp_stdio_relay.dylib";
  return "libopenbot_mcp_stdio_relay.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Outcome = { readonly value: RelayedMcpToolOutcome | null | undefined } | { readonly error: string };

function outcome(run: () => RelayedMcpToolOutcome | null | undefined): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function oracle(answer: JSONRPCResultResponse | JSONRPCErrorResponse | null): RelayedMcpToolOutcome {
  if (answer === null) return { error: sourceText("error.backend.mcpServerStoppedDuringCall") };
  if (!isJSONRPCResultResponse(answer)) return { error: boundedError(answer.error.message) };
  const decoded = CallToolResultSchema.safeParse(answer.result);
  return decoded.success ? { result: decoded.data } : { error: boundedError(decoded.error.message) };
}

function nativeOutcome(answer: JSONRPCResultResponse | JSONRPCErrorResponse | null): RelayedMcpToolOutcome | undefined {
  if (answer === null) {
    return relayOutcomeNative({
      kind: "stopped",
      errorText: sourceText("error.backend.mcpServerStoppedDuringCall"),
      result: null,
    });
  }
  if (!isJSONRPCResultResponse(answer)) {
    return relayOutcomeNative({ kind: "error", errorText: boundedError(answer.error.message), result: null });
  }
  const decoded = CallToolResultSchema.safeParse(answer.result);
  return decoded.success
    ? relayOutcomeNative({ kind: "result", errorText: null, result: decoded.data })
    : relayOutcomeNative({ kind: "error", errorText: boundedError(decoded.error.message), result: null });
}

function asAnswer(value: unknown): JSONRPCResultResponse | JSONRPCErrorResponse | null {
  return isJSONRPCResultResponse(value) || isJSONRPCErrorResponse(value) ? value : null;
}

const CASES: readonly {
  readonly name: string;
  readonly answer: JSONRPCResultResponse | JSONRPCErrorResponse | null;
}[] = [
  { name: "null-answer", answer: null },
  {
    name: "error-response",
    answer: { jsonrpc: "2.0", id: 1, error: { code: -32000, message: "server boom" } },
  },
  {
    name: "valid-result",
    answer: {
      jsonrpc: "2.0",
      id: 2,
      result: { content: [{ type: "text", text: "hello" }] },
    },
  },
  {
    name: "empty-result-default-content",
    answer: { jsonrpc: "2.0", id: 3, result: {} },
  },
  {
    name: "invalid-result-content",
    answer: asAnswer({ jsonrpc: "2.0", id: 4, result: { content: "nope" } }),
  },
  {
    name: "invalid-result-block",
    answer: asAnswer({
      jsonrpc: "2.0",
      id: 5,
      result: { content: [{ type: "text", text: 42 }] },
    }),
  },
];

function compare(name: string, answer: JSONRPCResultResponse | JSONRPCErrorResponse | null): void {
  const expected = outcome(() => oracle(answer));
  const native = outcome(() => nativeOutcome(answer));
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
  } catch {
    pass = false;
  }
  results.push({ name, pass });
}

function directChecks(): void {
  let pass = true;
  try {
    const request: JSONRPCRequest = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-01-01", capabilities: { roots: { listChanged: true } } },
    };
    assert.strictEqual(
      handshakeClientNative(request.params?.protocolVersion, request.params?.capabilities),
      JSON.stringify([request.params?.protocolVersion, request.params?.capabilities]),
    );
    assert.strictEqual(handshakeClientNative(undefined, undefined), "[null,null]");
  } catch {
    pass = false;
  }
  process.env.OPENBOT_MCP_STDIO_RELAY_DISABLED = "1";
  const disabledUndefined =
    relayOutcomeNative({ kind: "error", errorText: "x", result: null }) === undefined &&
    handshakeClientNative("v", {}) === undefined;
  delete process.env.OPENBOT_MCP_STDIO_RELAY_DISABLED;
  results.push({ name: "direct-checks", pass: pass && disabledUndefined });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_MCP_STDIO_RELAY_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `mcp stdio relay library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry.name, entry.answer);
  directChecks();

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
