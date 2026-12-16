import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as mcpGatewayOps } from "../src/backend/agent/mcp-gateway-native";
import { setStateNative } from "../src/backend/agent/provider-accounts-native";
import { handleLineNative } from "../src/backend/instructions-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-thirtythree-native-e2e");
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
  "drop-detail",
  mcpGatewayOps.dropTextNative({ reason: "failed_in_provider", isProgramPath: false }),
  "detail",
);
push(
  results,
  "drop-unsupported",
  mcpGatewayOps.dropTextNative({ reason: "unsupported_schema", isProgramPath: false }),
  "unsupported",
);
push(
  results,
  "drop-missing",
  mcpGatewayOps.dropTextNative({ reason: "command_not_found", isProgramPath: true }),
  "missing",
);
push(results, "drop-generic", mcpGatewayOps.dropTextNative({ reason: "other", isProgramPath: false }), "generic");
push(
  results,
  "sign-ins",
  mcpGatewayOps.signInsNative({
    configs: [
      { id: "s1", transport: "http" },
      { id: "s2", transport: "stdio" },
      { id: "s3", transport: "http" },
    ],
    needsFlags: [true, false, false],
    signedInFlags: [true, false, true],
  }),
  [
    { mcpServerId: "s1", signedIn: false, needsSignIn: true },
    { mcpServerId: "s3", signedIn: true, needsSignIn: false },
  ],
);
push(
  results,
  "service-sign-ins",
  mcpGatewayOps.serviceSignInsNative({
    rows: [
      {
        id: "a",
        name: "A",
        proxied: true,
        signedIn: true,
        hostnameOk: true,
        fragment: "acct",
        strippedUrl: "https://h/mcp",
      },
      {
        id: "b",
        name: "B",
        proxied: true,
        signedIn: true,
        hostnameOk: true,
        fragment: null,
        strippedUrl: "https://h/mcp",
      },
      {
        id: "c",
        name: "C",
        proxied: false,
        signedIn: true,
        hostnameOk: true,
        fragment: null,
        strippedUrl: "https://h/mcp",
      },
    ],
  }),
  [
    { id: "b", name: null, url: "https://h/mcp" },
    { id: "a", name: "A", url: "https://h/mcp" },
  ],
);
push(results, "handle-line-resolve", handleLineNative({ line: '{"id": 7, "result": {"x": 1}}', pendingIds: [7] }), {
  action: "resolve",
  id: 7,
  result: { x: 1 },
});
push(
  results,
  "handle-line-reject",
  handleLineNative({ line: '{"id": 3, "error": {"kind": "bad", "message": "nope"}}', pendingIds: [3] }),
  { action: "reject", id: 3, kind: "bad", message: "nope", reason: null, operation: null },
);
push(results, "handle-line-ignore", handleLineNative({ line: "not json", pendingIds: [1] }), { action: "ignore" });
push(
  results,
  "set-state-connected",
  setStateNative({
    current: {
      state: "checking",
      email: "a@x.dev",
      organization: null,
      message: null,
      usesApiKey: false,
      checkedAt: 5,
    },
    patchState: "connected",
    patchEmailPresent: false,
    patchEmail: null,
    patchOrganizationPresent: false,
    patchOrganization: null,
    patchMessagePresent: false,
    patchMessage: null,
    patchUsesApiKey: null,
    nowMs: 999,
  }),
  {
    state: "connected",
    email: "a@x.dev",
    organization: null,
    message: null,
    usesApiKey: false,
    checkedAt: 999,
    changed: true,
    fromState: "checking",
  },
);
push(
  results,
  "set-state-keep",
  setStateNative({
    current: { state: "error", email: null, organization: "Org", message: "m", usesApiKey: true, checkedAt: 7 },
    patchState: null,
    patchEmailPresent: true,
    patchEmail: "new@x.dev",
    patchOrganizationPresent: false,
    patchOrganization: null,
    patchMessagePresent: false,
    patchMessage: null,
    patchUsesApiKey: false,
    nowMs: 999,
  }),
  {
    state: "error",
    email: "new@x.dev",
    organization: "Org",
    message: "m",
    usesApiKey: false,
    checkedAt: 7,
    changed: false,
    fromState: "error",
  },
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
  throw new Error(`${report.failed} misc sweep thirtythree case(s) differ. See ${join(outDir, "report.json")}`);
}
