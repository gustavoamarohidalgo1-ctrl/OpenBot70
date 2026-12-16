import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { Schema } from "effect";
import { operations as workflowStoreOps } from "../src/backend/workflows/workflow-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "graph-parts-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): Schema.Json | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
const native = parseNative(
  workflowStoreOps.graphPartsNative(
    [
      {
        node_id: "n1",
        kind: "trigger",
        x: 10,
        y: 20,
        width: null,
        height: 40,
        font: null,
        locked: 1,
        fields_json: '{"trigger":"manual"}',
        schedule_json: null,
      },
    ],
    [{ edge_id: "e1", from_node_id: "n1", to_node_id: "n1", port_type: "then", branch: null }],
  ),
);
const nodes = isDynamicRecord(native) && Array.isArray(native.nodes) ? native.nodes : undefined;
const firstNode = isDynamicRecord(nodes?.[0]) ? nodes[0] : undefined;
const edges = isDynamicRecord(native) && Array.isArray(native.edges) ? native.edges : undefined;
results.push({
  name: "graph-parts",
  pass:
    firstNode?.id === "n1" &&
    firstNode?.locked === true &&
    isDynamicRecord(firstNode?.at) &&
    firstNode.at.x === 10 &&
    isDynamicRecord(firstNode?.size) &&
    firstNode.size.height === 40 &&
    Array.isArray(edges) &&
    isDynamicRecord(edges[0]) &&
    !("branch" in edges[0]),
  nativeUsed: native !== undefined,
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
  throw new Error(`${report.failed} graph parts case(s) differ. See ${join(outDir, "report.json")}`);
}
