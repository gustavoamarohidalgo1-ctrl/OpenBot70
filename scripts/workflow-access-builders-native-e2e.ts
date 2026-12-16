import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkflowGraph } from "@openbot/contracts/ipc";
import { workflowChangeNeedsAdmin } from "../src/backend/workflows/workflow-access";
import { adminNodesNative, placeOutputsNative } from "../src/backend/workflows/workflow-access-builders-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "workflow-access-builders-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

type NodeInput = WorkflowGraph["nodes"][number];

function node(id: string, kind: NodeInput["kind"], fields: NodeInput["fields"]): NodeInput {
  return { id, kind, at: { x: 0, y: 0 }, fields };
}

function graph(nodes: NodeInput[]): WorkflowGraph {
  return { nodes, edges: [], strokes: [] };
}

const before = graph([
  node("out1", "output", { target: "channel", connectionId: "c1", placeId: "p1" }),
  node("agent1", "agent", { prompt: "hi" }),
]);
const afterPlace = graph([
  node("out1", "output", { target: "channel", connectionId: "c1", placeId: "p2" }),
  node("agent1", "agent", { prompt: "hi" }),
]);
const afterPrompt = graph([
  node("out1", "output", { target: "channel", connectionId: "c1", placeId: "p1" }),
  node("agent1", "agent", { prompt: "changed" }),
]);
const results: CaseResult[] = [];
function runCase(name: string, graphBefore: WorkflowGraph, graphAfter: WorkflowGraph): void {
  process.env.OPENBOT_WORKFLOW_ACCESS_BUILDERS_DISABLED = "1";
  const expected = workflowChangeNeedsAdmin(graphBefore, graphAfter);
  delete process.env.OPENBOT_WORKFLOW_ACCESS_BUILDERS_DISABLED;
  const nativePlaces = placeOutputsNative(graphBefore.nodes);
  const nativeAdmins = adminNodesNative(
    graphBefore.nodes.map((entry) => ({ id: entry.id, kind: entry.kind, needsAdmin: false, fields: entry.fields })),
    [],
  );
  const wired = workflowChangeNeedsAdmin(graphBefore, graphAfter);
  process.env.OPENBOT_WORKFLOW_ACCESS_BUILDERS_DISABLED = "1";
  const fallback = workflowChangeNeedsAdmin(graphBefore, graphAfter);
  delete process.env.OPENBOT_WORKFLOW_ACCESS_BUILDERS_DISABLED;
  const pass = wired === expected && fallback === expected && nativePlaces !== undefined && nativeAdmins !== undefined;
  results.push({ name, pass, nativeUsed: nativePlaces !== undefined });
}
runCase("place-changed", before, afterPlace);
runCase("prompt-changed", before, afterPrompt);
runCase("identical", before, before);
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
  throw new Error(`${report.failed} workflow access builders case(s) differ. See ${join(outDir, "report.json")}`);
}
