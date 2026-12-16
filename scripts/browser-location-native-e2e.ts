import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alwaysLocationKey, locationOrigin, locationOwner } from "../src/backend/browser-location";
import { operations as browserLocationOps } from "../src/backend/browser-location-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-location-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_BROWSER_LOCATION_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_BROWSER_LOCATION_DISABLED;
  const native = run();
  process.env.OPENBOT_BROWSER_LOCATION_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_BROWSER_LOCATION_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const keyCases: Array<{ readonly owner: string; readonly origin: string }> = [
  { owner: "*", origin: "https://example.com" },
  { owner: "agent:1", origin: "http://localhost:3000" },
  { owner: "", origin: "" },
];
for (const [index, entry] of keyCases.entries()) {
  compare(`always-key-${index}`, () => alwaysLocationKey(entry.owner, entry.origin));
}

const ownerCases: Array<{ readonly ownerAgentId: string | null; readonly ownerThreadId: string | null }> = [
  { ownerAgentId: "a1", ownerThreadId: "t1" },
  { ownerAgentId: null, ownerThreadId: "t1" },
  { ownerAgentId: null, ownerThreadId: null },
  { ownerAgentId: "", ownerThreadId: "t1" },
];
for (const [index, tab] of ownerCases.entries()) {
  compare(`owner-${index}`, () => locationOwner(tab));
}

const originCases: readonly string[] = [
  "https://example.com/path?q=1",
  "http://localhost:3000/",
  "ftp://example.com/",
  "not a url",
  "https://user:pass@example.com:8443/x",
  "",
  "about:blank",
];
for (const [index, url] of originCases.entries()) {
  compare(`origin-${index}`, () => locationOrigin(url));
}

delete process.env.OPENBOT_BROWSER_LOCATION_DISABLED;
results.push({
  name: "direct-facades",
  pass:
    browserLocationOps.alwaysLocationKeyNative("agent:1", "https://x.test") === "agent:1\nhttps://x.test" &&
    browserLocationOps.locationOwnerNative({ agentId: null, threadId: "t" }) === "thread:t" &&
    browserLocationOps.locationOriginNative({ protocol: "https:", origin: "https://x.test" }) === "https://x.test" &&
    browserLocationOps.locationOriginNative({ protocol: "ftp:", origin: "ftp://x.test" }) === null,
});
process.env.OPENBOT_BROWSER_LOCATION_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass:
    browserLocationOps.alwaysLocationKeyNative("a", "b") === undefined &&
    browserLocationOps.locationOwnerNative({ agentId: null, threadId: null }) === undefined &&
    browserLocationOps.locationOriginNative({ protocol: null, origin: null }) === undefined,
});
delete process.env.OPENBOT_BROWSER_LOCATION_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} browser-location case(s) differ. See ${join(outDir, "report.json")}`);
}
