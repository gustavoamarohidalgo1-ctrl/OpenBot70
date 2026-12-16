import { mkdirSync, writeFileSync } from "node:fs";
import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { join } from "node:path";
import {
  allowedHost,
  authorized,
  challengeError,
  clientInfo,
  initializeRequest,
  notificationMethods,
  onRoute,
  routeBearer,
  upstreamHeaders,
  withClientInfo,
} from "../src/backend/mcp-oauth-proxy";
import { operations as mcpOauthProxyOps, upstreamHeadersNative } from "../src/backend/mcp-oauth-proxy-native";

type JsonRpcId = string | number | null;
function jsonRpcRequests(body: Buffer | null): { batch: boolean; requests: JsonRpcId[] } {
  const native = mcpOauthProxyOps.jsonRpcRequestsNative.document<{ batch: boolean; requests: JsonRpcId[] }>(
    "object",
    body ? body.toString("utf8") : null,
  );
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "mcp-oauth-proxy-helpers-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(results, "on-route-match", mcpOauthProxyOps.onRouteNative("/mcp/abc", "/mcp"), onRoute("/mcp/abc", "/mcp"));
push(results, "on-route-miss", mcpOauthProxyOps.onRouteNative("/other", "/mcp"), onRoute("/other", "/mcp"));
push(
  results,
  "route-bearer",
  mcpOauthProxyOps.routeBearerNative("secret-key", "/route-1"),
  routeBearer("secret-key", "/route-1"),
);

const clientInfoValue = { version: "1.2.3", agentName: (key: string) => (key === "agent-1" ? "My Agent\u0007" : null) };
const infoNative = mcpOauthProxyOps.clientInfoNative("My Agent\u0007", "1.2.3");
push(results, "client-info", parsed(infoNative), clientInfo(clientInfoValue, "agent-1"));

const initBody = Buffer.from(
  JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024" } }),
);
const fakeRequest = new IncomingMessage(new Socket());
fakeRequest.headers = { "content-type": "application/json" };
push(
  results,
  "initialize-request",
  parsed(mcpOauthProxyOps.initializeRequestNative(initBody.toString("utf8"), "application/json")),
  initializeRequest(initBody, fakeRequest),
);
const withInfoNative = mcpOauthProxyOps.withClientInfoNative({
  body: initBody.toString("utf8"),
  contentType: "application/json",
  agentName: "My Agent",
  version: "1.2.3",
});
push(
  results,
  "with-client-info",
  withInfoNative === undefined ? undefined : withInfoNative,
  withClientInfo(initBody, fakeRequest, clientInfoValue, "agent-1").toString("utf8"),
);

push(
  results,
  "allowed-host",
  mcpOauthProxyOps.allowedHostNative("localhost:3000", 3000),
  allowedHost("localhost:3000", 3000),
);
push(
  results,
  "allowed-host-miss",
  mcpOauthProxyOps.allowedHostNative("example.com:3000", 3000),
  allowedHost("example.com:3000", 3000),
);
const authRequest = new IncomingMessage(new Socket());
authRequest.headers = { authorization: "Bearer token-123" };
push(
  results,
  "authorized",
  mcpOauthProxyOps.authorizedNative("Bearer token-123", "token-123"),
  authorized(authRequest, "token-123"),
);
push(
  results,
  "authorized-miss",
  mcpOauthProxyOps.authorizedNative("Bearer nope", "token-123"),
  authorized(authRequest, "nope"),
);

const target = {
  url: "https://example.com/mcp",
  token: "tok",
  headers: [
    { key: "x-api-key", value: "k1" },
    { key: "Authorization", value: "old" },
  ],
};
const reqHeaders = new IncomingMessage(new Socket());
reqHeaders.headers = { accept: "application/json", cookie: "session=x", "mcp-session-id": "s1" };
const upstreamNative = upstreamHeadersNative(target.headers, target.token, [
  { name: "accept", value: "application/json" },
  { name: "cookie", value: "session=x" },
  { name: "mcp-session-id", value: "s1" },
]);
const expectedHeaders = [
  { name: "accept", value: "application/json" },
  { name: "authorization", value: "Bearer tok" },
  { name: "mcp-session-id", value: "s1" },
  { name: "x-api-key", value: "k1" },
];
push(
  results,
  "upstream-headers",
  upstreamNative?.sort((a, b) => a.name.localeCompare(b.name)),
  expectedHeaders,
);
push(
  results,
  "upstream-headers-request",
  [...upstreamHeaders(target, target.token, reqHeaders).entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => a.name.localeCompare(b.name)),
  expectedHeaders,
);

const batchBody = Buffer.from(
  JSON.stringify([
    { jsonrpc: "2.0", id: 1, method: "tools/call" },
    { jsonrpc: "2.0", method: "notifications/progress" },
    { jsonrpc: "2.0", id: "abc", method: "ping" },
  ]),
);
push(
  results,
  "jsonrpc-requests",
  parsed(mcpOauthProxyOps.jsonRpcRequestsNative(batchBody.toString("utf8"))),
  jsonRpcRequests(batchBody),
);
push(
  results,
  "notification-methods",
  parsed(mcpOauthProxyOps.notificationMethodsNative(JSON.stringify([{ method: "notifications/cancelled" }]))),
  notificationMethods(Buffer.from(JSON.stringify([{ method: "notifications/cancelled" }]))),
);
push(
  results,
  "notification-methods-batch",
  parsed(mcpOauthProxyOps.notificationMethodsNative(JSON.stringify([{ method: "notifications/initialized" }]))),
  notificationMethods(Buffer.from(JSON.stringify([{ method: "notifications/initialized" }]))),
);

const fakeResponse = new Response(null, {
  headers: { "www-authenticate": 'Bearer error="invalid_token", scope="read"' },
});
push(
  results,
  "challenge-error",
  mcpOauthProxyOps.challengeErrorNative('Bearer error="invalid_token", scope="read"'),
  challengeError(fakeResponse),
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
  throw new Error(`${report.failed} mcp oauth proxy case(s) differ. See ${join(outDir, "report.json")}`);
}
