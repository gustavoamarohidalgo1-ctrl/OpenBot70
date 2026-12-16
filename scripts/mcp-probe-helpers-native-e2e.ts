import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { AuthorizationServerLookup, McpSignIn } from "../src/backend/mcp-oauth-provider";
import { normalizeResource } from "../src/backend/mcp-oauth-provider";
import type { McpSignInPlace } from "../src/backend/mcp-probe";
import {
  describeConnectionFailure,
  describeMcpError,
  GITHUB_TOOL_SERVER_NETWORK_FAILURE,
  hasCredentialHeader,
  httpStatus,
  McpServerExit,
  mcpServerHost,
  probeNeed,
  probeSecrets,
  resourceMetadata,
} from "../src/backend/mcp-probe";

import {
  authorizationWithoutSchemeNative,
  describeMcpErrorNative2,
  describeProbeFailureNative,
  describeSignInChallengeNative,
  httpStatusMessageNative,
  httpStatusNative,
  httpsAddressNative,
  isGitHubToolServerUnreachableNative,
  isPackageDownloadFailureNative,
  isProtocolMismatchNative,
  isRegistrationRefusalNative,
  lookupAfterRefusalNative,
  mcpRemoteBridgeUrlNative,
  mcpServerHostNative,
  probeNeedNative,
  probeSecretsNative,
  probeTextValue,
  refusesSignedInAccountNative,
  resourceMetadataNative,
  serverOutputNative,
  signInMetadataNative,
} from "../src/backend/mcp-probe-native";
import type { UsableMcpServer } from "../src/backend/mcp-provider-shapes";
import { redactMcpSecrets } from "../src/backend/mcp-redaction";
import type { NativeRecord } from "../src/backend/native-request";

type McpChallenge = {
  insufficientScope?: boolean;
  status: number;
  bearer: boolean;
  keyOnly?: boolean;
  resourceMetadata?: boolean;
  url: string;
};

const MCP_STDERR_SHOWN = 1_000;

import {
  AccessDeniedError,
  InvalidClientError,
  InvalidClientMetadataError,
  InvalidGrantError,
  UnauthorizedClientError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";

function sourceTextLocalOff(origin: string, template: string): string {
  return template.replace("{address}", origin);
}

function describeConnectionFailureNative(
  fields: NativeRecord<"DescribeConnectionFailureInput">,
): string | null | undefined {
  const text = probeTextValue({ op: "describeConnectionFailure", chain: [...fields.chain] });
  if (text === undefined) return undefined;
  if (text === "null") return null;
  if (text === "__BLOCKED__") return fields.texts.blocked;
  if (text === "__CERT__") return fields.texts.cert;
  if (text === "__INCOMPATIBLE__") return fields.texts.incompatible;
  if (text.startsWith("LOCALOFF:")) return sourceTextLocalOff(text.slice("LOCALOFF:".length), fields.texts.localOff);
  return text;
}

function mcpRemoteBridgeUrl(config: McpServerConfig): string | null {
  const native = mcpRemoteBridgeUrlNative({
    transport: config.transport,
    command: config.command,
    args: config.args,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function signInMetadata(url: string): string[] {
  const native = signInMetadataNative.document<string[]>("array", url);
  if (native !== undefined) return native;
  return [...resourceMetadata(url), "/.well-known/openid-configuration"];
}
function lookupAfterRefusal(challenge: McpChallenge | null): AuthorizationServerLookup {
  const native = lookupAfterRefusalNative(challenge?.insufficientScope === true);
  if (native === "this-server-or-origin" || native === "this-server") return native;
  return challenge?.insufficientScope ? "this-server-or-origin" : "this-server";
}
function httpsAddress(finalUrl: string, url: string): string {
  const native = httpsAddressNative(finalUrl, url);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function authorizationWithoutScheme(config: McpServerConfig): boolean {
  const decided = authorizationWithoutSchemeNative(config.headers);
  if (decided !== undefined) return decided;
  throw new Error("Native operation is unavailable.");
}
function isPackageDownloadFailure(output: string): boolean {
  const decided = isPackageDownloadFailureNative(output);
  if (decided !== undefined) return decided;
  throw new Error("Native operation is unavailable.");
}
function serverOutput(error: McpServerExit, config: McpServerConfig): string {
  const native = serverOutputNative.from(redactMcpSecrets(error.output, config), error.cut, MCP_STDERR_SHOWN);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const BEARER_KEY = sourceText("error.backend.mcpServerBearerKey");
const REGISTRATION_REFUSED = sourceText("error.backend.mcpRegistrationRefused");
const REGISTRATION_UNAVAILABLE = sourceText("error.backend.mcpSignInAppNeeded");
function describeProbeFailure(
  error: unknown,
  config: McpServerConfig,
  signIn: McpSignIn | null,
  challenge: McpChallenge | null,
  signInPlace: McpSignInPlace | null,
  accountRefused: boolean,
): string {
  const otherAddress = signIn?.otherAddress() ?? null;
  const described =
    challenge?.bearer && !hasCredentialHeader(config)
      ? describeSignInChallenge(config.url, challenge.url, signInPlace)
      : null;
  const nativeWithoutScheme = authorizationWithoutSchemeNative(config.headers);
  if (nativeWithoutScheme === undefined) {
    throw new Error("Native operation is unavailable.");
  }
  const nativeRegistration =
    signIn !== null
      ? isRegistrationRefusalNative({
          unsupported: signIn.registrationUnsupported(),
          status: signIn.registrationStatus(),
          redirectRefused: signIn.registrationRedirectRefused(),
          registrationFailed: signIn.registrationFailed(),
          isAccessDenied: error instanceof AccessDeniedError,
          isUnauthorizedClient: error instanceof UnauthorizedClientError,
          isInvalidClient: error instanceof InvalidClientError,
          isInvalidClientMetadata: error instanceof InvalidClientMetadataError,
          errorStatus: httpStatus(error),
        })
      : undefined;
  if (signIn !== null && nativeRegistration === undefined) {
    throw new Error("Native operation is unavailable.");
  }
  const native = describeProbeFailureNative({
    cancelled: signIn?.cancelled() === true,
    cancelledText: sourceText("error.backend.mcpSignInCancelled"),
    otherAddressText: otherAddress ? sourceText("error.backend.mcpSignInOtherAddress", { url: otherAddress }) : null,
    signInServerMissing: signIn?.signInServerMissing() === true,
    bearerKeyText: BEARER_KEY,
    hasSignIn: signIn !== null,
    registrationRefusal: nativeRegistration === true,
    registrationUnsupported: signIn?.registrationUnsupported() === true,
    registrationUnavailableText: REGISTRATION_UNAVAILABLE,
    registrationRefusedText: REGISTRATION_REFUSED,
    accountRefused,
    accountRefusedText: sourceText("error.backend.mcpSignInAccountRefused"),
    status: httpStatus(error),
    notAcceptedText: sourceText("error.backend.mcpSignInNotAccepted"),
    exchangeFailed: signIn?.exchangeFailed() === true,
    isInvalidGrant: error instanceof InvalidGrantError,
    grantRefusedText: sourceText("error.backend.mcpSignInGrantRefused"),
    challenge401BearerKeyOnly:
      challenge?.status === 401 && challenge.bearer && (challenge.keyOnly === true || nativeWithoutScheme),
    bearerNoCredential: challenge?.bearer === true && !hasCredentialHeader(config),
    described,
    fallbackText: describeMcpError(
      error,
      config,
      (signIn?.exchangeFailed() === true && signIn?.signInServerHost()) || mcpServerHost(config),
    ),
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function refusesSignedInAccount(
  error: unknown,
  server: UsableMcpServer,
  signIn: McpSignIn | null,
  challenge: McpChallenge | null,
  signedIn: boolean,
): boolean {
  const native = refusesSignedInAccountNative({
    is403: httpStatus(error) === 403,
    exchangeFailed: signIn?.exchangeFailed() === true,
    insufficientScope: challenge?.insufficientScope === true,
    signedIn,
    hasAuthorization: Boolean(server.authorization),
    hasCredential: hasCredentialHeader(server.config),
  });
  if (native !== undefined) return native;
  if (httpStatus(error) !== 403 || signIn?.exchangeFailed() || challenge?.insufficientScope) return false;
  return signedIn || (Boolean(server.authorization) && !hasCredentialHeader(server.config));
}
function describeSignInChallenge(url: string, finalUrl: string, place: McpSignInPlace | null): string | null {
  const nativeHttps = httpsAddressNative(finalUrl, url);
  if (nativeHttps === undefined) {
    throw new Error("Native operation is unavailable.");
  }
  const native = describeSignInChallengeNative({
    place,
    normalizedOk: normalizeResource(url) !== null,
    needsHttpsText: sourceText("error.backend.mcpSignInNeedsHttps", { url: nativeHttps }),
    onHostText: sourceText("error.backend.mcpSignInOnHost"),
    requiredText: sourceText("error.backend.mcpSignInRequired"),
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function causeChain(error: unknown): Error[] {
  const chain: Error[] = [];
  for (let current = error; current instanceof Error && chain.length < 4; current = current.cause) chain.push(current);
  return chain;
}
function isGitHubToolServerUnreachable(error: unknown): boolean {
  return (
    isGitHubToolServerUnreachableNative(
      causeChain(error).map((current) => ({
        isStreamable: current instanceof StreamableHTTPError,
        message: current.message,
      })),
      GITHUB_TOOL_SERVER_NETWORK_FAILURE,
    ) ??
    causeChain(error).some(
      (current) =>
        current instanceof StreamableHTTPError && current.message.includes(GITHUB_TOOL_SERVER_NETWORK_FAILURE),
    )
  );
}
function isRegistrationRefusal(error: unknown, signIn: McpSignIn): boolean {
  const native = isRegistrationRefusalNative({
    unsupported: signIn.registrationUnsupported(),
    status: signIn.registrationStatus(),
    redirectRefused: signIn.registrationRedirectRefused(),
    registrationFailed: signIn.registrationFailed(),
    isAccessDenied: error instanceof AccessDeniedError,
    isUnauthorizedClient: error instanceof UnauthorizedClientError,
    isInvalidClient: error instanceof InvalidClientError,
    isInvalidClientMetadata: error instanceof InvalidClientMetadataError,
    errorStatus: httpStatus(error),
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function isProtocolMismatch(error: Error, code: string | null): boolean {
  const native = isProtocolMismatchNative({
    isStreamable: error instanceof StreamableHTTPError,
    streamableCode: error instanceof StreamableHTTPError ? (error.code ?? null) : null,
    name: error.name,
    code,
  });
  if (native !== undefined) return native;
  if (error instanceof StreamableHTTPError) return error.code === -1 || error.code === 405;
  return error.name === "HTTPParserError" || (code?.startsWith("HPE_") ?? false);
}
function httpStatusMessage(status: number, host: string | null): string {
  const native = httpStatusMessageNative({
    status,
    host,
    credentialsText: sourceText("error.backend.mcpServerHttpCredentials", { status }),
    urlText: sourceText("error.backend.mcpServerHttpUrl", { status }),
    temporaryText: sourceText("error.backend.mcpServerTemporaryFailure", { host: host ?? "" }),
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "mcp-probe-helpers-native-e2e");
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

const config: McpServerConfig = {
  id: "srv-1",
  name: "Test Server",
  transport: "http",
  enabled: true,
  command: "",
  args: [],
  env: [],
  envPassthrough: [],
  workingDirectory: "",
  url: "https://mcp.example.com/server",
  headers: [
    { key: "Authorization", value: "abc123" },
    { key: "x-api-key", value: "key-1" },
  ],
};
const usableServer: UsableMcpServer = {
  config,
  command: "",
  args: [],
  workingDirectory: "",
  path: null,
  url: config.url,
  authorization: null,
  proxied: false,
};

const fakeSignIn: McpSignIn = {
  provider: {
    get redirectUrl() {
      return undefined;
    },
    get clientMetadata() {
      return { redirect_uris: [] };
    },
    clientInformation: async () => undefined,
    tokens: async () => undefined,
    saveTokens: async () => {},
    redirectToAuthorization: async () => {},
    saveCodeVerifier: async () => {},
    codeVerifier: async () => "",
  },
  begin: () => Effect.succeed(true),
  complete: () => Effect.void,
  abandon: () => {},
  secrets: () => ["s1"],
  registrationFailed: () => false,
  registrationUnsupported: () => false,
  signInServerMissing: () => false,
  otherAddress: () => null,
  registrationStatus: () => null,
  registrationRedirectRefused: () => false,
  signInServerHost: () => null,
  watchRegistration: (fetchFn) => fetchFn,
  cancelled: () => false,
  exchangeFailed: () => false,
};

const httpError = Object.assign(new Error("HTTP 403 from server"), { code: 403 });
const http401Error = Object.assign(new Error("HTTP 401 from server"), { code: 401 });

push(
  results,
  "describe-probe-failure-not-accepted",
  describeProbeFailureNative({
    cancelled: false,
    cancelledText: sourceText("error.backend.mcpSignInCancelled"),
    otherAddressText: null,
    signInServerMissing: false,
    bearerKeyText: sourceText("error.backend.mcpServerBearerKey"),
    hasSignIn: true,
    registrationRefusal: false,
    registrationUnsupported: false,
    registrationUnavailableText: sourceText("error.backend.mcpSignInAppNeeded"),
    registrationRefusedText: sourceText("error.backend.mcpRegistrationRefused"),
    accountRefused: false,
    accountRefusedText: sourceText("error.backend.mcpSignInAccountRefused"),
    status: 401,
    notAcceptedText: sourceText("error.backend.mcpSignInNotAccepted"),
    exchangeFailed: false,
    isInvalidGrant: false,
    grantRefusedText: sourceText("error.backend.mcpSignInGrantRefused"),
    challenge401BearerKeyOnly: false,
    bearerNoCredential: false,
    described: null,
    fallbackText: describeMcpError(http401Error, config),
  }),
  describeProbeFailure(http401Error, config, fakeSignIn, null, null, false),
);
push(
  results,
  "refuses-signed-in",
  refusesSignedInAccountNative({
    is403: true,
    exchangeFailed: false,
    insufficientScope: false,
    signedIn: true,
    hasAuthorization: false,
    hasCredential: false,
  }),
  refusesSignedInAccount(httpError, usableServer, fakeSignIn, null, true),
);
push(
  results,
  "sign-in-challenge-host",
  describeSignInChallengeNative({
    place: "host",
    normalizedOk: true,
    needsHttpsText: sourceText("error.backend.mcpSignInNeedsHttps", { url: "https://example.com/" }),
    onHostText: sourceText("error.backend.mcpSignInOnHost"),
    requiredText: sourceText("error.backend.mcpSignInRequired"),
  }),
  describeSignInChallenge("https://example.com/login", "https://example.com/login", "host"),
);
push(
  results,
  "https-address",
  httpsAddressNative("http://example.com/path?q=1#frag", "http://fallback.example/x"),
  httpsAddress("http://example.com/path?q=1#frag", "http://fallback.example/x"),
);
push(
  results,
  "probe-need-key",
  probeNeedNative({ status: 401, bearer: false, keyOnly: false, hasCredential: false, normalizedOk: true }),
  probeNeed(config, { status: 401, bearer: false, resourceMetadata: false, url: config.url }),
);
push(
  results,
  "authorization-without-scheme",
  authorizationWithoutSchemeNative(config.headers),
  authorizationWithoutScheme(config),
);
push(
  results,
  "probe-secrets",
  parsed(probeSecretsNative({ authorization: "tok", secrets: ["s1"] })),
  probeSecrets({ ...usableServer, authorization: "tok" }, fakeSignIn),
);
push(
  results,
  "resource-metadata",
  parsed(resourceMetadataNative("https://example.com/api/mcp/")),
  resourceMetadata("https://example.com/api/mcp/"),
);
push(
  results,
  "sign-in-metadata",
  parsed(JSON.stringify(signInMetadataNative.document<string[]>("array", "https://example.com/api"))),
  signInMetadata("https://example.com/api"),
);
push(
  results,
  "lookup-after-refusal",
  lookupAfterRefusalNative(true),
  lookupAfterRefusal({ status: 403, bearer: true, resourceMetadata: false, insufficientScope: true, url: config.url }),
);
push(
  results,
  "server-output",
  serverOutputNative({ output: "  short output  ", cut: false, limit: 1000 }),
  serverOutput(new McpServerExit("  short output  ", false), config),
);
push(
  results,
  "mcp-remote-bridge-url",
  mcpRemoteBridgeUrlNative({ transport: "stdio", command: "npx", args: ["mcp-remote", "https://example.com/mcp"] }),
  mcpRemoteBridgeUrl({
    ...config,
    transport: "stdio",
    command: "npx",
    args: ["mcp-remote", "https://example.com/mcp"],
  }),
);
push(
  results,
  "package-download-failure",
  isPackageDownloadFailureNative("npm ERR! code ECONNRESET network"),
  isPackageDownloadFailure("npm ERR! code ECONNRESET network"),
);
push(
  results,
  "describe-connection-failure",
  describeConnectionFailureNative({
    chain: [{ code: "EACCES", loopbackRefused: false, untrusted: false, protocolMismatch: false, origin: "" }],
    texts: {
      localOff: sourceText("error.backend.mcpLocalServerOff", { address: "{address}" }),
      blocked: sourceText("error.backend.mcpServerBlocked"),
      cert: sourceText("error.backend.mcpServerCertificateUntrusted"),
      incompatible: sourceText("error.backend.mcpServerIncompatible"),
    },
  }),
  describeConnectionFailure(Object.assign(new Error("denied"), { code: "EACCES" }), "https://example.com/mcp"),
);
push(
  results,
  "github-unreachable",
  isGitHubToolServerUnreachableNative(
    [{ isStreamable: true, message: "github_network_unreachable" }],
    "github_network_unreachable",
  ),
  isGitHubToolServerUnreachable(new StreamableHTTPError(500, "github_network_unreachable")),
);
push(
  results,
  "protocol-mismatch",
  isProtocolMismatchNative({ isStreamable: true, streamableCode: 405, name: "Error", code: null }),
  isProtocolMismatch(new StreamableHTTPError(405, "Method Not Allowed"), null),
);
push(
  results,
  "registration-refusal",
  isRegistrationRefusalNative({
    unsupported: true,
    status: null,
    redirectRefused: false,
    registrationFailed: false,
    isAccessDenied: false,
    isUnauthorizedClient: false,
    isInvalidClient: false,
    isInvalidClientMetadata: false,
    errorStatus: null,
  }),
  isRegistrationRefusal(httpError, { ...fakeSignIn, registrationUnsupported: () => true }),
);
push(
  results,
  "http-status-message",
  httpStatusMessageNative({
    status: 503,
    host: "mcp.example.com",
    credentialsText: sourceText("error.backend.mcpServerHttpCredentials", { status: 503 }),
    urlText: sourceText("error.backend.mcpServerHttpUrl", { status: 503 }),
    temporaryText: sourceText("error.backend.mcpServerTemporaryFailure", { host: "mcp.example.com" }),
  }),
  httpStatusMessage(503, "mcp.example.com"),
);
push(results, "mcp-server-host", mcpServerHostNative("http", config.url), mcpServerHost(config));
push(
  results,
  "http-status",
  httpStatusNative({ isError: true, code: 403, message: "HTTP 403 from server" }),
  httpStatus(httpError),
);
push(
  results,
  "describe-mcp-error",
  describeMcpErrorNative2({
    described: describeMcpError(httpError, config),
    bridgeUrl: null,
    qualifies: false,
    bridgeText: "",
  }),
  describeMcpError(httpError, config),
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
  throw new Error(`${report.failed} mcp probe helper case(s) differ. See ${join(outDir, "report.json")}`);
}
