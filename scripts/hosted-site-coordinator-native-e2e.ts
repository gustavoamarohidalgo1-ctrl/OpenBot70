import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HostedSiteSummary } from "@openbot/contracts/ipc";
import type { HostedSiteMutationContext } from "../src/backend/agent/hosted-site-coordinator";
import {
  appendEventNative,
  approvalArgsNative,
  approvalDetailsNative,
  flushTerminalDecisionNative,
  mutationArgsNative,
  mutationResultNative,
  reconcileEventsNative,
  reconcileSkipFlagsNative,
  terminalContextNative,
  terminalEventNative,
  toolFailureNative,
} from "../src/backend/agent/hosted-site-coordinator-native";
import type { ActiveHostedSiteConversationEvent } from "../src/backend/openbot-database";

const outDir = join(import.meta.dir, "..", ".openbot-build", "hosted-site-coordinator-native-e2e");
mkdirSync(outDir, { recursive: true });

const results: Array<{ name: string; pass: boolean; nativeUsed: boolean }> = [];

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function record(name: string, pass: boolean): void {
  results.push({ name, pass, nativeUsed: true });
}

function throwsWith(name: string, run: () => unknown, message: string): void {
  try {
    run();
    record(name, false);
  } catch (error) {
    record(name, error instanceof Error && error.message === message);
  }
}

function siteOf(overrides: Partial<HostedSiteSummary> = {}): HostedSiteSummary {
  return {
    id: "site-1",
    hostname: "mysite.openbot.site",
    url: "https://mysite.openbot.site/",
    title: "My Site",
    description: "Site description",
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

function detailsOf(
  overrides: Partial<{ siteId: string | null; title: string; hostname: string | null; url: string | null }> = {},
) {
  return {
    siteId: "site-1",
    title: "My Site",
    hostname: "mysite.openbot.site",
    url: "https://mysite.openbot.site/",
    ...overrides,
  };
}

for (const [recordOk, tryRecordOk, expected] of [
  [true, true, { deletePending: true, deliver: true }],
  [true, false, { deletePending: false, deliver: true }],
  [false, true, { deletePending: true, deliver: true }],
  [false, false, { deletePending: false, deliver: false }],
] as const) {
  record(
    `flush:${String(recordOk)}-${String(tryRecordOk)}`,
    same(flushTerminalDecisionNative({ recordOk, tryRecordOk }), expected),
  );
}

record(
  "skip-flags:mixed",
  same(
    reconcileSkipFlagsNative({
      pendingPairs: [{ agentId: "a1", operationId: "op1" }],
      events: [
        { agentId: "a1", operationId: "op1" },
        { agentId: "a1", operationId: "op2" },
        { agentId: "a2", operationId: "op1" },
      ],
    }),
    { skipFlags: [true, false, false] },
  ),
);
record("skip-flags:empty", same(reconcileSkipFlagsNative({ pendingPairs: [], events: [] }), { skipFlags: [] }));

const publishParsed = approvalArgsNative("publish_site", {
  sourcePath: "  /tmp/site  ",
  title: "  My Site  ",
  description: "  Description  ",
  spaFallback: true,
});
record(
  "approval-args:publish",
  same(publishParsed, {
    action: "publish",
    siteId: null,
    publish: { sourcePath: "/tmp/site", title: "My Site", description: "Description", spaFallback: true },
    replace: null,
  }),
);

const publishNoSpa = approvalArgsNative("publish_site", {
  sourcePath: "/tmp/site",
  title: "My Site",
  description: "Description",
});
record(
  "approval-args:publish-no-spa",
  same(publishNoSpa, {
    action: "publish",
    siteId: null,
    publish: { sourcePath: "/tmp/site", title: "My Site", description: "Description" },
    replace: null,
  }),
);

const replaceParsed = approvalArgsNative("replace_site", {
  sourcePath: "/tmp/site",
  title: "New Title",
  description: "Desc",
  siteId: "  site-1  ",
  spaFallback: false,
});
record(
  "approval-args:replace",
  same(replaceParsed, {
    action: "replace",
    siteId: "site-1",
    publish: null,
    replace: {
      sourcePath: "/tmp/site",
      title: "New Title",
      description: "Desc",
      spaFallback: false,
      siteId: "site-1",
    },
  }),
);

const deleteParsed = approvalArgsNative("delete_site", { siteId: " site-1 " });
record(
  "approval-args:delete",
  same(deleteParsed, { action: "delete", siteId: "site-1", publish: null, replace: null }),
);

const mutationDelete = mutationArgsNative("delete", { siteId: "site-1", title: "ignored" });
record(
  "mutation-args:delete",
  same(mutationDelete, { action: "delete", siteId: "site-1", publish: null, replace: null }),
);
record(
  "mutation-args:publish",
  same(mutationArgsNative("publish", { sourcePath: "/tmp/a", title: "T", description: "D" }), {
    action: "publish",
    siteId: null,
    publish: { sourcePath: "/tmp/a", title: "T", description: "D" },
    replace: null,
  }),
);
record(
  "mutation-args:replace",
  same(mutationArgsNative("replace", { sourcePath: "/tmp/a", title: "T", description: "D", siteId: "site-1" }), {
    action: "replace",
    siteId: "site-1",
    publish: null,
    replace: { sourcePath: "/tmp/a", title: "T", description: "D", siteId: "site-1" },
  }),
);

throwsWith(
  "approval-args:missing-record",
  () => approvalArgsNative("publish_site", null),
  "Hosted site arguments are required.",
);
throwsWith("approval-args:delete-missing", () => approvalArgsNative("delete_site", {}), "siteId is required.");
throwsWith(
  "approval-args:delete-long",
  () => approvalArgsNative("delete_site", { siteId: "x".repeat(129) }),
  "siteId is too long.",
);
throwsWith(
  "approval-args:publish-missing-source",
  () => approvalArgsNative("publish_site", { title: "T", description: "D" }),
  "sourcePath is required.",
);
throwsWith(
  "approval-args:publish-blank-title",
  () => approvalArgsNative("publish_site", { sourcePath: "/a", title: "   ", description: "D" }),
  "title is required.",
);
throwsWith(
  "approval-args:publish-long-title",
  () => approvalArgsNative("publish_site", { sourcePath: "/a", title: "😀".repeat(61), description: "D" }),
  "title is too long.",
);
throwsWith(
  "approval-args:publish-missing-description",
  () => approvalArgsNative("publish_site", { sourcePath: "/a", title: "T" }),
  "description is required.",
);
throwsWith(
  "approval-args:publish-null-spa",
  () => approvalArgsNative("publish_site", { sourcePath: "/a", title: "T", description: "D", spaFallback: null }),
  "spaFallback must be a boolean.",
);
throwsWith(
  "approval-args:publish-number-spa",
  () => approvalArgsNative("publish_site", { sourcePath: "/a", title: "T", description: "D", spaFallback: 1 }),
  "spaFallback must be a boolean.",
);
throwsWith(
  "approval-args:replace-missing-site",
  () => approvalArgsNative("replace_site", { sourcePath: "/a", title: "T", description: "D" }),
  "siteId is required.",
);
throwsWith(
  "mutation-args:missing-record",
  () => mutationArgsNative("delete", []),
  "Hosted site arguments are required.",
);

const publishDetails = approvalDetailsNative("publish_site", publishNoSpa, null);
record(
  "approval-details:publish",
  same(publishDetails, {
    reason: 'Publish "My Site" as a public site on openbot.site.',
    permissions: { fileSystem: { read: ["/tmp/site"], write: [] }, network: true },
    eventDetails: { siteId: null, title: "My Site", hostname: null, url: null },
  }),
);

const quotedParsed = approvalArgsNative("publish_site", {
  sourcePath: "/tmp/site",
  title: 'He said "hi"',
  description: "D",
});
record(
  "approval-details:publish-json-title",
  same(
    approvalDetailsNative("publish_site", quotedParsed, null).reason,
    'Publish "He said \\"hi\\"" as a public site on openbot.site.',
  ),
);

const site = siteOf();
record(
  "approval-details:delete",
  same(approvalDetailsNative("delete_site", deleteParsed, site), {
    reason: "Delete mysite.openbot.site from openbot.site.",
    permissions: { fileSystem: { read: [], write: [] }, network: true },
    eventDetails: detailsOf(),
  }),
);
record(
  "approval-details:replace",
  same(approvalDetailsNative("replace_site", replaceParsed, site), {
    reason: 'Replace mysite.openbot.site with "New Title".',
    permissions: { fileSystem: { read: ["/tmp/site"], write: [] }, network: true },
    eventDetails: detailsOf({ title: "New Title" }),
  }),
);
throwsWith(
  "approval-details:invalid-details",
  () => approvalDetailsNative("delete_site", deleteParsed, siteOf({ title: "\u00a0" })),
  "Valid hosted site event details are required.",
);

const deleteResult = mutationResultNative("delete", "site-1", null, detailsOf());
record(
  "mutation-result:delete",
  same(deleteResult, {
    response: { success: true, contentItems: [{ type: "inputText", text: '{"deleted":true,"siteId":"site-1"}' }] },
    eventDetails: detailsOf(),
  }),
);
record(
  "mutation-result:publish",
  same(mutationResultNative("publish", null, site, null), {
    response: { success: true, contentItems: [{ type: "inputText", text: JSON.stringify(site) }] },
    eventDetails: detailsOf(),
  }),
);
record(
  "mutation-result:replace",
  same(mutationResultNative("replace", "custom-id", site, null), {
    response: { success: true, contentItems: [{ type: "inputText", text: JSON.stringify(site) }] },
    eventDetails: detailsOf({ siteId: "custom-id" }),
  }),
);

const context: HostedSiteMutationContext = {
  agentId: "agent-1",
  operationId: "op-1",
  action: "publish",
  params: {
    threadId: "thread-1",
    turnId: "turn-1",
    callId: "op-1",
    namespace: "openbot",
    tool: "publish_site",
    arguments: {},
  },
  eventDetails: detailsOf({ siteId: null, hostname: null, url: null }),
};

const successDetails = detailsOf();
const event = terminalEventNative(context, "succeeded", successDetails, "thread-public-1", "2026-01-01T00:00:00.000Z");
record(
  "terminal-event:build",
  same(event, {
    agentId: "agent-1",
    threadId: "thread-public-1",
    turnId: "turn-1",
    operationId: "op-1",
    action: "publish",
    status: "succeeded",
    details: successDetails,
    markerCommandId: "hosted-site-event:agent-1:op-1:succeeded",
    createdAt: "2026-01-01T00:00:00.000Z",
  }),
);
throwsWith(
  "terminal-event:empty-operation",
  () =>
    terminalEventNative(
      { ...context, operationId: "" },
      "succeeded",
      successDetails,
      "thread-public-1",
      "2026-01-01T00:00:00.000Z",
    ),
  "A valid hosted site operation id is required.",
);
throwsWith(
  "terminal-event:long-item-type",
  () =>
    terminalEventNative(
      { ...context, operationId: "x".repeat(120) },
      "succeeded",
      successDetails,
      "thread-public-1",
      "2026-01-01T00:00:00.000Z",
    ),
  "The hosted site event item type is too long.",
);
throwsWith(
  "terminal-event:invalid-details",
  () =>
    terminalEventNative(
      context,
      "succeeded",
      detailsOf({ title: "   " }),
      "thread-public-1",
      "2026-01-01T00:00:00.000Z",
    ),
  "Valid hosted site event details are required.",
);

const eventContext = terminalContextNative(event);
record(
  "terminal-context:publish",
  same(eventContext, {
    agentId: "agent-1",
    operationId: "op-1",
    action: "publish",
    params: {
      threadId: "thread-public-1",
      turnId: "turn-1",
      callId: "op-1",
      namespace: "openbot",
      tool: "publish_site",
      arguments: {},
    },
    eventDetails: successDetails,
  }),
);
const deleteContext = terminalContextNative({
  ...event,
  action: "delete",
  status: "cancelled",
  markerCommandId: "hosted-site-event:agent-1:op-1:cancelled",
});
record("terminal-context:delete-tool", deleteContext.params.tool === "delete_site");

const runningPlan = appendEventNative(
  context,
  "running",
  context.eventDetails,
  "thread-public-1",
  "2026-01-01T00:00:00.000Z",
);
record(
  "append-event:running",
  same(runningPlan, {
    append: {
      agentId: "agent-1",
      threadId: "thread-public-1",
      message: {
        id: "hosted-site-event:op-1:running",
        turnId: "turn-1",
        author: "system",
        source: "system",
        text: JSON.stringify(context.eventDetails),
        createdAt: "2026-01-01T00:00:00.000Z",
        status: "completed",
        itemType: "hosted-site-event:publish:running:op-1",
      },
      eventType: "hosted-site.publish-running",
      commandId: "hosted-site-event:agent-1:op-1:running",
      detail: { action: "publish", status: "running", operationId: "op-1", siteId: null },
    },
    activeEvent: {
      agentId: "agent-1",
      threadId: "thread-public-1",
      turnId: "turn-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      event: { action: "publish", status: "running", operationId: "op-1", ...context.eventDetails },
    },
  }),
);
const succeededPlan = appendEventNative(
  context,
  "succeeded",
  successDetails,
  "thread-public-1",
  "2026-01-02T00:00:00.000Z",
);
record(
  "append-event:succeeded",
  same(succeededPlan, {
    append: {
      agentId: "agent-1",
      threadId: "thread-public-1",
      message: {
        id: "hosted-site-event:op-1:succeeded",
        turnId: "turn-1",
        author: "system",
        source: "system",
        text: JSON.stringify(successDetails),
        createdAt: "2026-01-02T00:00:00.000Z",
        status: "completed",
        itemType: "hosted-site-event:publish:succeeded:op-1",
      },
      eventType: "hosted-site.publish-succeeded",
      commandId: "hosted-site-event:agent-1:op-1:succeeded",
      detail: { action: "publish", status: "succeeded", operationId: "op-1", siteId: "site-1" },
    },
    activeEvent: null,
  }),
);
throwsWith(
  "append-event:invalid-details",
  () => appendEventNative(context, "running", detailsOf({ title: "" }), "thread-public-1", "2026-01-01T00:00:00.000Z"),
  "Valid hosted site event details are required.",
);

const activeEvents: ActiveHostedSiteConversationEvent[] = [
  {
    agentId: "agent-1",
    threadId: "thread-1",
    turnId: "turn-9",
    createdAt: "2026-01-01T00:00:00.000Z",
    event: {
      action: "replace",
      status: "running",
      operationId: "op-active",
      siteId: "site-1",
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
  },
  {
    agentId: "agent-1",
    threadId: "thread-2",
    turnId: "turn-10",
    createdAt: "2026-01-01T00:00:00.000Z",
    event: {
      action: "delete",
      status: "running",
      operationId: "op-pending",
      siteId: "site-1",
      title: "My Site",
      hostname: "mysite.openbot.site",
      url: "https://mysite.openbot.site/",
    },
  },
];
const reconcile = reconcileEventsNative(
  [{ ...event, operationId: "op-pending", markerCommandId: "hosted-site-event:agent-1:op-pending:succeeded" }],
  activeEvents,
);
record(
  "reconcile-events:contexts",
  same(reconcile, {
    contexts: [
      {
        agentId: "agent-1",
        operationId: "op-active",
        action: "replace",
        params: {
          threadId: "thread-1",
          turnId: "turn-9",
          callId: "op-active",
          namespace: "openbot",
          tool: "replace_site",
          arguments: {},
        },
        eventDetails: detailsOf(),
      },
    ],
  }),
);

const failureMessage = 'Boom "quoted"';
record(
  "tool-failure",
  same(toolFailureNative(failureMessage), {
    success: false,
    contentItems: [{ type: "inputText", text: JSON.stringify({ error: failureMessage }) }],
  }),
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
  throw new Error(`${report.failed} hosted site coordinator case(s) differ. See ${join(outDir, "report.json")}`);
}
