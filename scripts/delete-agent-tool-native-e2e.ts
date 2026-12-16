import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentSummary } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { type DeleteAgentToolOptions, handleDeleteAgentTool } from "../src/backend/agent/delete-agent-tool";
import {
  busyMessageNative,
  deleteGuardsNative,
  deleteSummaryNative,
  joinCommaNative,
  removalErrorCodeNative,
} from "../src/backend/agent/delete-agent-tool-native";
import { ToolOperationFailed } from "../src/backend/agent/tool-operation";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("agent/delete-agent-tool");
function cardLabelNative(
  agent: { id: string; name: string },
  agents: readonly { id: string; name: string }[],
): string | undefined {
  if (typeof agent.id !== "string" || typeof agent.name !== "string") return undefined;
  for (const other of agents) {
    if (typeof other.id !== "string" || typeof other.name !== "string") return undefined;
  }
  return callNative.api.cardLabel(
    agent.id,
    agent.name,
    agents.map((other) => ({ id: other.id, name: other.name })),
  );
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "delete-agent-tool-native-e2e");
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

const guardCases: Array<{
  name: string;
  input: Parameters<typeof deleteGuardsNative>[0];
  expected: string;
}> = [
  { name: "self", input: { includesSelf: true, requestedByPerson: true }, expected: "self" },
  { name: "self-beats-person", input: { includesSelf: true, requestedByPerson: false }, expected: "self" },
  { name: "not-person", input: { includesSelf: false, requestedByPerson: false }, expected: "person" },
  { name: "ok", input: { includesSelf: false, requestedByPerson: true }, expected: "ok" },
];

for (const entry of guardCases) {
  const native = deleteGuardsNative(entry.input);
  record(`guards:${entry.name}`, native === entry.expected, native !== undefined);
}

record(
  "label:shared",
  cardLabelNative({ id: "a1", name: "Twin" }, [
    { id: "a1", name: "Twin" },
    { id: "a2", name: "Twin" },
  ]) === "Twin (a1)",
  true,
);
record(
  "label:unique",
  cardLabelNative({ id: "a1", name: "Solo" }, [
    { id: "a1", name: "Solo" },
    { id: "a2", name: "Twin" },
  ]) === "Solo",
  true,
);
record("label:self-only", cardLabelNative({ id: "a1", name: "Solo" }, [{ id: "a1", name: "Solo" }]) === "Solo", true);

record(
  "busy:message",
  busyMessageNative([{ agentId: "a1", name: "Twin", error: "busy now" }]) ===
    'No agent was deleted, and no card was shown. These agents cannot be deleted now: [{"agentId":"a1","name":"Twin","error":"busy now"}]. Tell the user, or retry without them.',
  true,
);
record("busy:empty", busyMessageNative([]) !== undefined, true);

record("join:labels", joinCommaNative(["a", "b", "c"]) === "a, b, c", true);
record("join:empty", joinCommaNative([]) === "", true);
record("join:single", joinCommaNative(["only"]) === "only", true);

record("summary:all-ok", same(deleteSummaryNative([true, true]), { deleted: 2, failed: 0, hasNext: false }), true);
record(
  "summary:partial",
  same(deleteSummaryNative([true, false, true]), { deleted: 2, failed: 1, hasNext: true }),
  true,
);
record("summary:empty", same(deleteSummaryNative([]), { deleted: 0, failed: 0, hasNext: false }), true);

function agentOf(id: string, name: string): AgentSummary {
  return {
    id,
    name,
    title: name,
    description: "",
    notifications: true,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    threadId: `thread-${id}`,
    workspacePath: `/work/${id}`,
    preview: "",
    updatedAt: null,
    avatarSeed: id,
    avatarHue: null,
    avatarUrl: null,
  };
}

interface WiredCase {
  name: string;
  agentIds: string[];
  sender: string;
  requestedByPerson: boolean;
  busyIds: string[];
  failDeleteIds: string[];
  decision: "accept" | "decline" | "cancel";
}

async function wiredRun(disabled: boolean, entry: WiredCase): Promise<string> {
  if (disabled) process.env.OPENBOT_DELETE_AGENT_DISABLED = "1";
  else delete process.env.OPENBOT_DELETE_AGENT_DISABLED;
  const agents = [agentOf("a1", "Twin"), agentOf("a2", "Twin"), agentOf("a3", "Solo")];
  const options: DeleteAgentToolOptions = {
    listAgents: () => agents,
    ensureDeletable: (agentId) =>
      entry.busyIds.includes(agentId)
        ? Effect.fail(new ToolOperationFailed({ cause: new Error("agent is busy") }))
        : Effect.succeed(undefined),
    deleteAgent: (agentId) =>
      entry.failDeleteIds.includes(agentId)
        ? Effect.fail(new ToolOperationFailed({ cause: new Error("delete failed") }))
        : Effect.succeed(undefined),
    requestedByPerson: entry.requestedByPerson,
    approve: () => Effect.succeed(entry.decision),
    redactMcp: (text) => text,
  };
  try {
    const response = await Effect.runPromise(
      handleDeleteAgentTool(
        {
          threadId: "thread-a1",
          turnId: "turn-1",
          callId: "call-1",
          namespace: "openbot",
          tool: "delete_agent",
          arguments: { agentIds: entry.agentIds },
        },
        entry.sender,
        options,
      ),
    );
    return JSON.stringify(response);
  } catch (error) {
    return `error:${error instanceof Error ? error.message : String(error)}`;
  }
}

const wiredCases: WiredCase[] = [
  {
    name: "self-guard",
    agentIds: ["a1"],
    sender: "a1",
    requestedByPerson: true,
    busyIds: [],
    failDeleteIds: [],
    decision: "accept",
  },
  {
    name: "person-guard",
    agentIds: ["a2"],
    sender: "a1",
    requestedByPerson: false,
    busyIds: [],
    failDeleteIds: [],
    decision: "accept",
  },
  {
    name: "busy-blocks-all",
    agentIds: ["a2", "a3"],
    sender: "a1",
    requestedByPerson: true,
    busyIds: ["a3"],
    failDeleteIds: [],
    decision: "accept",
  },
  {
    name: "accept-deletes",
    agentIds: ["a2", "a3"],
    sender: "a1",
    requestedByPerson: true,
    busyIds: [],
    failDeleteIds: [],
    decision: "accept",
  },
  {
    name: "declined",
    agentIds: ["a2"],
    sender: "a1",
    requestedByPerson: true,
    busyIds: [],
    failDeleteIds: [],
    decision: "decline",
  },
  {
    name: "cancelled",
    agentIds: ["a2"],
    sender: "a1",
    requestedByPerson: true,
    busyIds: [],
    failDeleteIds: [],
    decision: "cancel",
  },
  {
    name: "partial-failure",
    agentIds: ["a2", "a3"],
    sender: "a1",
    requestedByPerson: true,
    busyIds: [],
    failDeleteIds: ["a3"],
    decision: "accept",
  },
  {
    name: "unknown-agent",
    agentIds: ["ghost"],
    sender: "a1",
    requestedByPerson: true,
    busyIds: [],
    failDeleteIds: [],
    decision: "accept",
  },
];

for (const entry of wiredCases) {
  const expected = await wiredRun(true, entry);
  const actual = await wiredRun(false, entry);
  record(`wired:${entry.name}`, actual === expected, true);
}

process.env.OPENBOT_DELETE_AGENT_DISABLED = "1";
const disabledGuard = deleteGuardsNative({ includesSelf: true, requestedByPerson: true });
const disabledLabel = cardLabelNative({ id: "a1", name: "Twin" }, [{ id: "a2", name: "Twin" }]);
delete process.env.OPENBOT_DELETE_AGENT_DISABLED;
record("disabled:facade-fallback", disabledGuard === undefined && disabledLabel === undefined, false);

results.push({
  name: "removal-error-code",
  pass:
    JSON.stringify(
      removalErrorCodeNative([
        { code: null, codeValid: false, errcode: null },
        { code: "EACCES", codeValid: true, errcode: 13 },
      ]),
    ) === '{"code":"EACCES","errcode":13}' &&
    JSON.stringify(removalErrorCodeNative([{ code: null, codeValid: false, errcode: null }])) === "{}" &&
    JSON.stringify(removalErrorCodeNative([{ code: "ENOENT", codeValid: true, errcode: null }])) ===
      '{"code":"ENOENT"}',
  nativeUsed: true,
});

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
  throw new Error(`${report.failed} delete agent case(s) differ. See ${join(outDir, "report.json")}`);
}
