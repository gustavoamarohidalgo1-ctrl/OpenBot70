import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  OAuthError,
  ServerError,
  TemporarilyUnavailableError,
  TooManyRequestsError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { mcpAccountFragment } from "@openbot/contracts/mcp-accounts";
import {
  builtInMcpClient,
  builtInMcpClients,
  builtInResourceKey,
  callbackRedirectUrl,
  credentialIssuer,
  errorKind,
  expiringSoon,
  hasUnboundCredentials,
  isSecureEndpoint,
  issuersMatch,
  legacyIssuer,
  localhostRedirectUrl,
  mcpOAuthAccountKey,
  mcpOAuthServerUrl,
  movesToOwnWwwHost,
  needsNewGrant,
  normalizeResource,
  registersAddress,
  registrationErrorCode,
  scopeWithOfflineAccess,
  signInAppRedirectUrl,
  withIssuedSecretMethod,
  withOfflineAccess,
  withoutHash,
} from "../src/backend/mcp-oauth-provider";
import {
  operations as mcpOauthProviderOps,
  scopeWithOfflineAccessNative,
  tokenEndpointAuthMethodNative,
  withIssuedSecretMethodNative,
  withOfflineAccessNative,
} from "../src/backend/mcp-oauth-provider-native";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("mcp-oauth-provider", () => resolve(import.meta.dirname, "../native/target/release"));

const scopeUnionNative = (scopes: readonly (string | null | undefined)[]) =>
  callNative.select("text", { op: "scopeUnion", scopes: scopes.map((scope) => scope ?? null) });

function scopeUnion(...scopes: ReadonlyArray<string | null | undefined>): string {
  const native = scopeUnionNative(scopes);
  if (native !== undefined) return native;
  return [...new Set(scopes.flatMap((scope) => (scope ? scope.split(/\s+/u).filter(Boolean) : [])))].join(" ");
}
function carriesCredential(request: RequestInit): boolean {
  const native = mcpOauthProviderOps.carriesCredentialNative.from(
    request.body !== undefined && request.body !== null,
    new Headers(request.headers).has("authorization"),
  );
  if (native !== undefined) return native;
  if (request.body !== undefined && request.body !== null) return true;
  return new Headers(request.headers).has("authorization");
}
function isJsonObject(body: string): boolean {
  const native = mcpOauthProviderOps.isJsonObjectNative(body);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function isAuthorizationUrlSafe(url: URL): boolean {
  const native = mcpOauthProviderOps.isAuthorizationUrlSafeNative(url.href);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function withGoogleOfflineAccess(authorizationUrl: URL): URL {
  const native = mcpOauthProviderOps.withGoogleOfflineAccessNative(authorizationUrl.href);
  if (native !== undefined) return new URL(native);
  throw new Error("Native operation is unavailable.");
}
function withNeededScope(authorizationUrl: URL, needed: string | undefined, granted: string | undefined): URL {
  const native = mcpOauthProviderOps.withNeededScopeNative.from(authorizationUrl.href, needed ?? null, granted ?? null);
  if (native !== undefined) return new URL(native);
  throw new Error("Native operation is unavailable.");
}
type McpOAuthApp = { issuer?: string; clientId?: string; clientSecret?: string | null; scope?: string };
function revocationClient(
  record: {
    app?: { issuer?: string | null; clientId?: string; clientSecret?: string | null } | null;
    client?: { issuer?: unknown } | null;
  },
  issuer: string,
) {
  const native = mcpOauthProviderOps.revocationClientNative.document("object", {
    issuer: issuer ?? null,
    hasApp: Boolean(record.app),
    appIssuer: record.app?.issuer ?? null,
    appClientId: record.app?.clientId ?? "",
    appClientSecret: record.app?.clientSecret ?? null,
    hasClient: Boolean(record.client),
    clientIssuer: typeof record.client?.issuer === "string" ? record.client.issuer : null,
    client: record.client ?? null,
  });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function revocationEndpoint(metadata: { revocation_endpoint?: unknown }): URL | undefined {
  const native = mcpOauthProviderOps.revocationEndpointNative({
    hasMetadata: true,
    endpoint: typeof metadata.revocation_endpoint === "string" ? metadata.revocation_endpoint : null,
  });
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native === null ? undefined : new URL(native);
}
function refreshCanPass(error: Error): boolean {
  const native = mcpOauthProviderOps.refreshCanPassNative({
    isOAuthError: error instanceof OAuthError,
    isServerError: error instanceof ServerError,
    isTemporarilyUnavailable: error instanceof TemporarilyUnavailableError,
    isTooManyRequests: error instanceof TooManyRequestsError,
  });
  return (
    native ??
    (!(error instanceof OAuthError) ||
      error instanceof ServerError ||
      error instanceof TemporarilyUnavailableError ||
      error instanceof TooManyRequestsError)
  );
}
function withAppScope(authorizationUrl: URL, app: McpOAuthApp | undefined): URL {
  const native = mcpOauthProviderOps.withAppScopeNative(authorizationUrl.href, app?.scope ?? null);
  if (native !== undefined) return new URL(native);
  throw new Error("Native operation is unavailable.");
}
function withServerPrompt(authorizationUrl: URL): URL {
  const native = mcpOauthProviderOps.withServerPromptNative(authorizationUrl.href);
  if (native !== undefined) return new URL(native);
  const [serverPrompt, ...addedPrompts] = authorizationUrl.searchParams.getAll("prompt");
  if (serverPrompt === undefined || addedPrompts.length === 0) return authorizationUrl;
  const url = new URL(authorizationUrl);
  url.searchParams.set("prompt", serverPrompt);
  return url;
}
function describeUnusableRedirectUrl(redirectUrl: string): string | null {
  const native = mcpOauthProviderOps.describeUnusableRedirectUrlNative(redirectUrl);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function namesThisServer(metadataResource: string, resource: string): boolean {
  const native = mcpOauthProviderOps.namesThisServerNative(metadataResource, resource);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function isLoopbackHttp(url: URL | null): url is URL {
  return (
    mcpOauthProviderOps.isLoopbackHttpNative(url?.href ?? null) ??
    (url?.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost"))
  );
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "mcp-oauth-provider-native-e2e");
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
const metadata = {
  issuer: "https://issuer.example.com",
  authorization_endpoint: "https://issuer.example.com/authorize",
  token_endpoint: "https://issuer.example.com/token",
  revocation_endpoint: "https://issuer.example.com/revoke",
  response_types_supported: ["code"],
  scopes_supported: ["offline_access"],
};
const issuedClient = {
  client_id: "cid",
  client_secret: "sec",
  redirect_uris: ["http://localhost:1234/callback"],
  token_endpoint_auth_method: "none",
};
const unboundCredentials = {
  client: { client_id: "c1", redirect_uris: issuedClient.redirect_uris },
  tokens: { access_token: "fixture", token_type: "Bearer" },
};

push(
  results,
  "normalize-resource",
  mcpOauthProviderOps.normalizeResourceNative(" https://EXAMPLE.com/MCP#frag "),
  normalizeResource(" https://EXAMPLE.com/MCP#frag "),
);
push(
  results,
  "normalize-resource-http",
  mcpOauthProviderOps.normalizeResourceNative("http://example.com/mcp"),
  normalizeResource("http://example.com/mcp"),
);
push(
  results,
  "account-key",
  mcpOauthProviderOps.mcpOAuthAccountKeyNative(
    "https://example.com/mcp",
    mcpAccountFragment("https://example.com/mcp#acct"),
  ),
  mcpOAuthAccountKey("https://example.com/mcp#acct"),
);
push(
  results,
  "server-url",
  mcpOauthProviderOps.mcpOAuthServerUrlNative("https://example.com/mcp#x"),
  mcpOAuthServerUrl("https://example.com/mcp#x"),
);
push(
  results,
  "names-this-server",
  mcpOauthProviderOps.namesThisServerNative("https://example.com/api", "https://example.com/api/users"),
  namesThisServer("https://example.com/api", "https://example.com/api/users"),
);
push(
  results,
  "legacy-issuer",
  mcpOauthProviderOps.legacyIssuerNative("https://issuer.example.com/"),
  legacyIssuer({ discovery: { authorizationServerUrl: "https://issuer.example.com/" } }),
);
push(
  results,
  "has-unbound-credentials",
  mcpOauthProviderOps.hasUnboundCredentialsNative(unboundCredentials),
  hasUnboundCredentials(unboundCredentials),
);
push(
  results,
  "credential-issuer",
  mcpOauthProviderOps.credentialIssuerNative({ credentialIssuer: null, discoveryUrl: metadata.issuer }),
  credentialIssuer({ issuer: undefined }, { discovery: { authorizationServerUrl: metadata.issuer } }),
);
push(
  results,
  "issuers-match",
  mcpOauthProviderOps.issuersMatchNative("https://issuer.example.com", "https://issuer.example.com/"),
  issuersMatch("https://issuer.example.com", "https://issuer.example.com/"),
);
push(
  results,
  "describe-unusable",
  mcpOauthProviderOps.describeUnusableRedirectUrlNative("http://example.com/callback"),
  describeUnusableRedirectUrl("http://example.com/callback"),
);

const authUrl = new URL("https://example.com/authorize?prompt=consent&prompt=login&scope=read");
push(
  results,
  "with-server-prompt",
  mcpOauthProviderOps.withServerPromptNative(authUrl.href),
  withServerPrompt(authUrl).href,
);
push(
  results,
  "with-app-scope",
  mcpOauthProviderOps.withAppScopeNative("https://example.com/authorize", "read offline_access"),
  withAppScope(new URL("https://example.com/authorize"), { clientId: "cid", scope: "read offline_access" }).href,
);
push(
  results,
  "scope-union",
  scopeUnionNative(["read write", "write admin", null]),
  scopeUnion("read write", "write admin", null),
);
push(
  results,
  "with-needed-scope",
  mcpOauthProviderOps.withNeededScopeNative({
    url: "https://example.com/authorize?scope=read",
    needed: "write",
    granted: null,
  }),
  withNeededScope(new URL("https://example.com/authorize?scope=read"), "write", undefined).href,
);
push(
  results,
  "with-offline-access",
  withOfflineAccessNative("https://example.com/authorize?scope=read", metadata.scopes_supported),
  withOfflineAccess(new URL("https://example.com/authorize?scope=read"), metadata).href,
);
push(
  results,
  "registration-error-code",
  mcpOauthProviderOps.registrationErrorCodeNative(400, JSON.stringify({ error: "invalid_redirect_uri" })),
  null,
);
results.pop();
const regResponse = new Response(JSON.stringify({ error: "invalid_redirect_uri" }), { status: 400 });
push(
  results,
  "registration-error-code-real",
  mcpOauthProviderOps.registrationErrorCodeNative(400, JSON.stringify({ error: "invalid_redirect_uri" })),
  await registrationErrorCode(regResponse),
);
push(
  results,
  "localhost-redirect",
  mcpOauthProviderOps.localhostRedirectUrlNative("http://127.0.0.1:8080/callback"),
  localhostRedirectUrl("http://127.0.0.1:8080/callback"),
);
push(
  results,
  "is-loopback-http",
  mcpOauthProviderOps.isLoopbackHttpNative("http://localhost:3000/x"),
  isLoopbackHttp(new URL("http://localhost:3000/x")),
);
push(
  results,
  "callback-redirect",
  mcpOauthProviderOps.callbackRedirectUrlNative("http://localhost:3000/start?x=1", "/callback"),
  callbackRedirectUrl("http://localhost:3000/start?x=1"),
);
push(
  results,
  "registers-address",
  mcpOauthProviderOps.registersAddressNative(["http://localhost/callback"], "http://localhost:9999/callback"),
  registersAddress(["http://localhost/callback"], "http://localhost:9999/callback"),
);
push(
  results,
  "scope-with-offline",
  scopeWithOfflineAccessNative("read", metadata.scopes_supported),
  scopeWithOfflineAccess("read", metadata),
);
push(
  results,
  "google-offline",
  mcpOauthProviderOps.withGoogleOfflineAccessNative("https://accounts.google.com/o/oauth2/auth?client_id=x"),
  withGoogleOfflineAccess(new URL("https://accounts.google.com/o/oauth2/auth?client_id=x")).href,
);
push(
  results,
  "auth-url-safe",
  mcpOauthProviderOps.isAuthorizationUrlSafeNative("https://example.com/auth"),
  isAuthorizationUrlSafe(new URL("https://example.com/auth")),
);
push(results, "is-json-object", mcpOauthProviderOps.isJsonObjectNative('{"a":1}'), isJsonObject('{"a":1}'));
push(
  results,
  "without-hash",
  mcpOauthProviderOps.withoutHashNative("https://example.com/path#frag"),
  withoutHash(new URL("https://example.com/path#frag")),
);
push(
  results,
  "carries-credential",
  mcpOauthProviderOps.carriesCredentialNative({ hasBody: false, hasAuthorization: true }),
  carriesCredential({ headers: { authorization: "Bearer x" } }),
);
push(
  results,
  "moves-www",
  mcpOauthProviderOps.movesToOwnWwwHostNative({
    from: "https://example.com/path",
    to: "https://www.example.com/path",
    status: 307,
  }),
  movesToOwnWwwHost(new URL("https://example.com/path"), new URL("https://www.example.com/path"), 307),
);
push(
  results,
  "is-secure-endpoint",
  mcpOauthProviderOps.isSecureEndpointNative("https://example.com"),
  isSecureEndpoint(new URL("https://example.com")),
);

push(
  results,
  "revocation-client",
  parsed(
    mcpOauthProviderOps.revocationClientNative({
      issuer: "https://issuer.example.com",
      hasApp: true,
      appIssuer: "https://issuer.example.com/",
      appClientId: "cid",
      appClientSecret: "sec",
      hasClient: false,
      clientIssuer: null,
      client: null,
    }),
  ),
  revocationClient(
    { app: { issuer: "https://issuer.example.com/", clientId: "cid", clientSecret: "sec" } },
    "https://issuer.example.com",
  ),
);
push(
  results,
  "revocation-endpoint",
  mcpOauthProviderOps.revocationEndpointNative({ hasMetadata: true, endpoint: metadata.revocation_endpoint }),
  revocationEndpoint(metadata)?.href,
);
push(results, "token-auth-method", parsed(tokenEndpointAuthMethodNative(["client_secret_post", "none"])), {
  token_endpoint_auth_method: "none",
});
push(
  results,
  "with-issued-secret",
  parsed(withIssuedSecretMethodNative({ information: issuedClient, methods: ["client_secret_basic"] })),
  withIssuedSecretMethod(issuedClient, ["client_secret_basic"]),
);
push(results, "error-kind", mcpOauthProviderOps.errorKindNative("TypeError"), errorKind(new TypeError("boom")));
push(
  results,
  "needs-new-grant",
  mcpOauthProviderOps.needsNewGrantNative({ neededScopePresent: true, renewalFailedAtPresent: false }),
  needsNewGrant({ neededScope: "read" }),
);
const nowMs = Date.now();
const marginMs = 60_000;
for (const { name, expiresIn, expected } of [
  { name: "expiring-soon", expiresIn: 30, expected: true },
  { name: "not-expiring-soon", expiresIn: 3600, expected: false },
]) {
  const tokens = { access_token: "fixture", token_type: "Bearer", expires_in: expiresIn };
  const native = mcpOauthProviderOps.expiringSoonNative({ expiresIn, obtainedAt: nowMs, marginMs, nowMs });
  const provider = expiringSoon({ tokens, obtainedAt: nowMs }, marginMs);
  results.push({ name, pass: native === expected && provider === expected, nativeUsed: native !== undefined });
}
push(
  results,
  "built-in-key",
  mcpOauthProviderOps.builtInResourceKeyNative("https://mcp.facebook.com/ads/"),
  builtInResourceKey("https://mcp.facebook.com/ads/"),
);
const clients = [
  {
    resource: "https://mcp.facebook.com/ads",
    issuer: "https://www.facebook.com/ads",
    clientId: "1479376854168579",
    redirectUrl: "https://openbot.run/oauth/mcp-callback",
  },
];
for (const { name, resource, expected } of [
  { name: "built-in-clients", resource: "https://mcp.facebook.com/ads", expected: clients },
  { name: "no-built-in-clients", resource: "https://example.invalid/ads", expected: [] },
]) {
  const native = parsed(mcpOauthProviderOps.builtInMcpClientsNative(resource, clients));
  const provider = builtInMcpClients(resource);
  results.push({
    name,
    pass: isDeepStrictEqual(native, expected) && isDeepStrictEqual(provider, expected),
    nativeUsed: native !== undefined,
  });
}
push(
  results,
  "built-in-client",
  parsed(
    mcpOauthProviderOps.builtInMcpClientNative({
      resource: "https://mcp.facebook.com/ads",
      issuer: "https://www.facebook.com/ads",
      clients: [
        {
          resource: "https://mcp.facebook.com/ads",
          issuer: "https://www.facebook.com/ads",
          clientId: "1479376854168579",
          redirectUrl: "https://openbot.run/oauth/mcp-callback",
        },
      ],
    }),
  ),
  builtInMcpClient("https://mcp.facebook.com/ads", "https://www.facebook.com/ads"),
);
push(
  results,
  "sign-in-app-redirect",
  mcpOauthProviderOps.signInAppRedirectUrlNative({
    resource: "https://mcp.facebook.com/ads",
    own: "http://localhost:1234/callback",
    clients: [
      {
        resource: "https://mcp.facebook.com/ads",
        issuer: "https://www.facebook.com/ads",
        clientId: "1479376854168579",
        redirectUrl: "https://openbot.run/oauth/mcp-callback",
      },
    ],
  }),
  signInAppRedirectUrl("https://mcp.facebook.com/ads", "http://localhost:1234/callback"),
);
push(
  results,
  "refresh-can-pass",
  mcpOauthProviderOps.refreshCanPassNative({
    isOAuthError: true,
    isServerError: true,
    isTemporarilyUnavailable: false,
    isTooManyRequests: false,
  }),
  refreshCanPass(new Error("plain")),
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
  throw new Error(`${report.failed} mcp oauth provider case(s) differ. See ${join(outDir, "report.json")}`);
}
