import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { InitializeResponse } from "@agentclientprotocol/sdk";
import { acpSessionSteers } from "../src/backend/acp-session-steering";
import { acpSessionSteersNative } from "../src/backend/acp-session-steering-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-session-steering-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_ACP_SESSION_STEERING_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_ACP_SESSION_STEERING_DISABLED;
  const native = run();
  process.env.OPENBOT_ACP_SESSION_STEERING_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_ACP_SESSION_STEERING_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const cases: InitializeResponse[] = [
  { protocolVersion: 1, agentCapabilities: {}, _meta: { steering: { supported: true } } },
  { protocolVersion: 1, agentCapabilities: {}, _meta: { steering: { supported: false } } },
  { protocolVersion: 1, agentCapabilities: {}, _meta: { steering: { supported: "yes" } } },
  { protocolVersion: 1, agentCapabilities: {}, _meta: { steering: { supported: true, extra: 1 } } },
  { protocolVersion: 1, agentCapabilities: {}, _meta: { steering: [] } },
  { protocolVersion: 1, agentCapabilities: {}, _meta: { steering: null } },
  { protocolVersion: 1, agentCapabilities: {}, _meta: null },
  { protocolVersion: 1, agentCapabilities: {} },
  { protocolVersion: 1, agentCapabilities: {}, _meta: {} },
];
for (const [index, initialization] of cases.entries()) {
  compare(`session-steers-${index}`, () => acpSessionSteers(initialization));
}

delete process.env.OPENBOT_ACP_SESSION_STEERING_DISABLED;
results.push({
  name: "direct-facade",
  pass:
    acpSessionSteersNative({ _meta: { steering: { supported: true } } }) === true &&
    acpSessionSteersNative({ _meta: { steering: { supported: 1 } } }) === false &&
    acpSessionSteersNative({ _meta: "str" }) === false &&
    acpSessionSteersNative({ _meta: { steering: [] } }) === false &&
    acpSessionSteersNative(null) === false,
});
process.env.OPENBOT_ACP_SESSION_STEERING_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass: acpSessionSteersNative({ _meta: { steering: { supported: true } } }) === undefined,
});
delete process.env.OPENBOT_ACP_SESSION_STEERING_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} acp-session-steering case(s) differ. See ${join(outDir, "report.json")}`);
}
