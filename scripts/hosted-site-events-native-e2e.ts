import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HostedSiteSummary } from "@openbot/contracts/ipc";
import {
  hostedSiteAction,
  hostedSiteEventCommandId,
  hostedSiteEventDetails,
  hostedSiteEventMessageId,
  hostedSiteTool,
  isHostedSiteMutationTool,
} from "../src/backend/agent/hosted-site-events";
import {
  hostedSiteActionNative,
  hostedSiteCommandIdNative,
  hostedSiteMessageIdNative,
  hostedSiteToolNative,
  isHostedSiteMutationToolNative,
} from "../src/backend/agent/hosted-site-events-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "hosted-site-events-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const toolCases: Array<{ name: string; value: string; expected: boolean }> = [
  { name: "publish", value: "publish_site", expected: true },
  { name: "replace", value: "replace_site", expected: true },
  { name: "delete", value: "delete_site", expected: true },
  { name: "plain-publish", value: "publish", expected: false },
  { name: "empty", value: "", expected: false },
  { name: "uppercase", value: "PUBLISH_SITE", expected: false },
];

for (const entry of toolCases) {
  const actual = isHostedSiteMutationTool(entry.value);
  const native = isHostedSiteMutationToolNative(entry.value);
  record(`tool:${entry.name}`, actual === entry.expected && native === entry.expected, native !== undefined);
}

const actionCases: Array<{
  tool: "publish_site" | "replace_site" | "delete_site";
  action: "publish" | "replace" | "delete";
}> = [
  { tool: "publish_site", action: "publish" },
  { tool: "replace_site", action: "replace" },
  { tool: "delete_site", action: "delete" },
];

for (const entry of actionCases) {
  const actual = hostedSiteAction(entry.tool);
  const native = hostedSiteActionNative(entry.tool);
  const back = hostedSiteTool(entry.action);
  const backNative = hostedSiteToolNative(entry.action);
  record(
    `mapping:${entry.tool}`,
    actual === entry.action && native === entry.action && back === entry.tool && backNative === entry.tool,
    native !== undefined && backNative !== undefined,
  );
}

const messageActual = hostedSiteEventMessageId("op-1", "running");
const commandActual = hostedSiteEventCommandId("agent-1", "op-1", "failed");
const messageNative = hostedSiteMessageIdNative("op-1", "running");
const commandNative = hostedSiteCommandIdNative("agent-1", "op-1", "failed");
record(
  "ids:templates",
  messageActual === "hosted-site-event:op-1:running" &&
    commandActual === "hosted-site-event:agent-1:op-1:failed" &&
    messageNative === messageActual &&
    commandNative === commandActual,
  messageNative !== undefined && commandNative !== undefined,
);

function siteOf(overrides: Partial<HostedSiteSummary> = {}): HostedSiteSummary {
  return {
    id: "site-1",
    hostname: "mysite.openbot.site",
    url: "https://mysite.openbot.site/",
    title: "My Site",
    description: "",
    framework: "vanilla",
    status: "active",
    fileCount: 1,
    size: 10,
    expiresAt: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    serverId: null,
    ...overrides,
  };
}

const detailsCases: Array<{
  name: string;
  site: HostedSiteSummary;
  siteId?: string;
  expected: { siteId: string | null; title: string; hostname: string | null; url: string | null };
  nativeExpected: boolean;
}> = [
  {
    name: "base",
    site: siteOf(),
    expected: {
      siteId: "site-1",
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
    nativeExpected: true,
  },
  {
    name: "blank-title-uses-hostname",
    site: siteOf({ title: "   " }),
    expected: {
      siteId: "site-1",
      title: "mysite.openbot.site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
    nativeExpected: true,
  },
  {
    name: "invalid-hostname-title-fallback",
    site: siteOf({ title: "", hostname: "example.com", url: "https://example.com/" }),
    expected: { siteId: "site-1", title: "example.com", hostname: null, url: null },
    nativeExpected: true,
  },
  {
    name: "long-title",
    site: siteOf({ title: "t".repeat(200) }),
    expected: {
      siteId: "site-1",
      title: "t".repeat(120),
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
    nativeExpected: true,
  },
  {
    name: "padded-title",
    site: siteOf({ title: "  Hello World  " }),
    expected: {
      siteId: "site-1",
      title: "Hello World",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
    nativeExpected: true,
  },
  {
    name: "uppercase-hostname",
    site: siteOf({ hostname: "MySite.openbot.site", url: "https://MySite.openbot.site/" }),
    expected: { siteId: "site-1", title: "My Site", hostname: null, url: null },
    nativeExpected: true,
  },
  {
    name: "http-url-invalid",
    site: siteOf({ url: "http://mysite.openbot.site/" }),
    expected: { siteId: "site-1", title: "My Site", hostname: null, url: null },
    nativeExpected: true,
  },
  {
    name: "other-host-url",
    site: siteOf({ url: "https://other.openbot.site/" }),
    expected: { siteId: "site-1", title: "My Site", hostname: null, url: null },
    nativeExpected: true,
  },
  {
    name: "custom-site-id",
    site: siteOf(),
    siteId: "custom-id",
    expected: {
      siteId: "custom-id",
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
    nativeExpected: true,
  },
  {
    name: "site-id-spaced",
    site: siteOf(),
    siteId: "  spaced-id  ",
    expected: {
      siteId: "spaced-id",
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
    nativeExpected: true,
  },
  {
    name: "site-id-too-long",
    site: siteOf(),
    siteId: "x".repeat(129),
    expected: {
      siteId: null,
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
    nativeExpected: true,
  },
  {
    name: "site-id-empty",
    site: siteOf(),
    siteId: "",
    expected: {
      siteId: null,
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
    nativeExpected: true,
  },
  {
    name: "hostname-with-port",
    site: siteOf({ hostname: "mysite.openbot.site:8080", url: "https://mysite.openbot.site:8080/" }),
    expected: { siteId: "site-1", title: "My Site", hostname: null, url: null },
    nativeExpected: true,
  },
  {
    name: "nonascii-title",
    site: siteOf({ title: "Café Site" }),
    expected: {
      siteId: "site-1",
      title: "Café Site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
    nativeExpected: true,
  },
  {
    name: "https-url-default-port",
    site: siteOf({ url: "https://mysite.openbot.site:443/" }),
    expected: {
      siteId: "site-1",
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site:443/",
    },
    nativeExpected: true,
  },
  {
    name: "https-url-uppercase-host",
    site: siteOf({ url: "https://MySite.openbot.site/" }),
    expected: {
      siteId: "site-1",
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "https://MySite.openbot.site/",
    },
    nativeExpected: true,
  },
  {
    name: "local-http-url",
    site: siteOf({
      hostname: "mysite.openbot.site",
      url: "http://mysite.openbot.localhost:3000/",
    }),
    expected: {
      siteId: "site-1",
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "http://mysite.openbot.localhost:3000/",
    },
    nativeExpected: true,
  },
  {
    name: "local-http-default-port",
    site: siteOf({
      hostname: "mysite.openbot.site",
      url: "http://mysite.openbot.localhost:80/",
    }),
    expected: { siteId: "site-1", title: "My Site", hostname: null, url: null },
    nativeExpected: true,
  },
  {
    name: "url-path-invalid",
    site: siteOf({ url: "https://mysite.openbot.site/path" }),
    expected: { siteId: "site-1", title: "My Site", hostname: null, url: null },
    nativeExpected: true,
  },
  {
    name: "url-query-invalid",
    site: siteOf({ url: "https://mysite.openbot.site/?q=1" }),
    expected: { siteId: "site-1", title: "My Site", hostname: null, url: null },
    nativeExpected: true,
  },
  {
    name: "url-empty-query-valid",
    site: siteOf({ url: "https://mysite.openbot.site/?" }),
    expected: {
      siteId: "site-1",
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/?",
    },
    nativeExpected: true,
  },
];

for (const entry of detailsCases) {
  const actual =
    entry.siteId === undefined ? hostedSiteEventDetails(entry.site) : hostedSiteEventDetails(entry.site, entry.siteId);
  record(`details:${entry.name}`, same(actual, entry.expected), entry.nativeExpected);
}

process.env.OPENBOT_HOSTED_SITE_EVENTS_DISABLED = "1";
let disabledThrows = false;
try {
  hostedSiteEventDetails(siteOf());
} catch {
  disabledThrows = true;
}
const disabledNative = isHostedSiteMutationToolNative("publish_site");
delete process.env.OPENBOT_HOSTED_SITE_EVENTS_DISABLED;
record("disabled:native-required", disabledThrows && disabledNative === undefined, true);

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
  throw new Error(`${report.failed} hosted site event case(s) differ. See ${join(outDir, "report.json")}`);
}
