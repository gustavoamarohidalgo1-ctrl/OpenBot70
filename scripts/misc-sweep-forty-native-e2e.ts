import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as attentionRegistryOps } from "../src/backend/agent/attention-registry-native";
import { applyFoldNative } from "../src/backend/database/thread-message-fold-native";
import { operations as mcpOauthProviderOps } from "../src/backend/mcp-oauth-provider-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-forty-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(
  results,
  "apply-fold-message",
  applyFoldNative({
    branch: "message",
    latest: { activeTurnId: null, agentId: "ag", messages: [{ id: "m1", text: "old" }], revision: 0, threadId: "th" },
    activeTurnPresent: true,
    activeTurnId: "turn-9",
    snapshot: null,
    streamedMessage: null,
    appendedMessage: { id: "m2", text: "new" },
    importedMessage: null,
    mergedImported: null,
    removedIds: [],
    changedMessages: [],
    mergedChanged: [],
  }),
  {
    latest: {
      activeTurnId: "turn-9",
      agentId: "ag",
      messages: [
        { id: "m1", text: "old" },
        { id: "m2", text: "new" },
      ],
      revision: 0,
      threadId: "th",
    },
    applied: true,
  },
);
push(
  results,
  "apply-fold-changes",
  applyFoldNative({
    branch: "changes",
    latest: {
      activeTurnId: null,
      agentId: "ag",
      messages: [
        { id: "m1", text: "old" },
        { id: "m2", text: "keep" },
      ],
      revision: 0,
      threadId: "th",
    },
    activeTurnPresent: false,
    activeTurnId: null,
    snapshot: null,
    streamedMessage: null,
    appendedMessage: null,
    importedMessage: null,
    mergedImported: null,
    removedIds: ["m1"],
    changedMessages: [{ id: "m3", text: "added" }],
    mergedChanged: [null],
  }),
  {
    latest: {
      activeTurnId: null,
      agentId: "ag",
      messages: [
        { id: "m2", text: "keep" },
        { id: "m3", text: "added" },
      ],
      revision: 0,
      threadId: "th",
    },
    applied: true,
  },
);
push(
  results,
  "client-information-app",
  mcpOauthProviderOps.clientInformationNative({
    hasApp: true,
    issuer: "https://issuer.dev",
    activeIssuer: "https://issuer.dev",
    issuersMatch: true,
    appRefused: false,
    app: { clientId: "cid", clientSecret: "sec", issuer: "https://issuer.dev" },
    appRedirectUri: "https://app.dev/cb",
    builtIn: null,
    hasClient: false,
    exchangingCode: false,
    hasState: true,
    discoveryHasRegistration: false,
    retryPresent: false,
    metadataClient: false,
    retryRegistered: false,
    openedElsewhere: false,
    neverSignedIn: false,
    firstAddressRegistered: false,
    client: null,
  }),
  {
    action: "app",
    client: {
      client_id: "cid",
      client_secret: "sec",
      redirect_uris: ["https://app.dev/cb"],
      issuer: "https://issuer.dev",
    },
  },
);
push(
  results,
  "client-information-register",
  mcpOauthProviderOps.clientInformationNative({
    hasApp: false,
    issuer: null,
    activeIssuer: null,
    issuersMatch: false,
    appRefused: false,
    app: null,
    appRedirectUri: "",
    builtIn: null,
    hasClient: false,
    exchangingCode: false,
    hasState: true,
    discoveryHasRegistration: false,
    retryPresent: false,
    metadataClient: false,
    retryRegistered: false,
    openedElsewhere: false,
    neverSignedIn: false,
    firstAddressRegistered: false,
    client: null,
  }),
  { action: "register", client: null },
);
push(
  results,
  "surface-mcp-decline",
  attentionRegistryOps.surfaceMcpElicitationNative({
    hasOwner: true,
    hasQuestions: false,
    consentWithoutAsking: false,
    messagingThread: false,
    messagingRequestTurn: false,
  }),
  "decline",
);
push(
  results,
  "surface-mcp-consent",
  attentionRegistryOps.surfaceMcpElicitationNative({
    hasOwner: true,
    hasQuestions: true,
    consentWithoutAsking: true,
    messagingThread: true,
    messagingRequestTurn: false,
  }),
  "consent",
);
push(
  results,
  "surface-mcp-proceed",
  attentionRegistryOps.surfaceMcpElicitationNative({
    hasOwner: true,
    hasQuestions: true,
    consentWithoutAsking: false,
    messagingThread: false,
    messagingRequestTurn: false,
  }),
  "proceed",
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
  throw new Error(`${report.failed} misc sweep forty case(s) differ. See ${join(outDir, "report.json")}`);
}
