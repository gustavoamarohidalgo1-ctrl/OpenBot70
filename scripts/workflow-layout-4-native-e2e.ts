import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compactGraphNative } from "../src/backend/workflows/workflow-layout-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "workflow-layout-4-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => canonical(entry)).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const prepared = {
  nodes: [
    {
      id: "n1",
      kind: "agent",
      compactFields: { prompt: "hi" },
      schedule: null,
      locked: true,
      at: { x: 10, y: 20 },
      cardSize: { width: 200, height: 80 },
    },
    {
      id: "n2",
      kind: "trigger",
      compactFields: { trigger: "manual" },
      schedule: { kind: "daily", time: "09:00" },
      locked: null,
      at: { x: 0, y: 0 },
      cardSize: { width: 200, height: 80 },
    },
  ],
  edges: [
    { from: "n1", to: "n2", type: "text" },
    { from: "n2", to: "n1", type: "plain", branch: "yes" },
  ],
};
const results: CaseResult[] = [];
for (const layout of [true, false]) {
  const nativeText = compactGraphNative(prepared, layout);
  const native = nativeText ? JSON.parse(nativeText) : undefined;
  const expected = {
    nodes: prepared.nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      fields: node.compactFields,
      ...(node.schedule ? { schedule: node.schedule } : {}),
      ...(node.locked ? { locked: true } : {}),
      ...(layout ? { at: node.at, size: node.cardSize } : {}),
    })),
    edges: prepared.edges.map((edge) => ({
      from: edge.from,
      to: edge.to,
      ...(edge.type === "text" ? {} : { type: edge.type }),
      ...("branch" in edge && edge.branch ? { branch: edge.branch } : {}),
    })),
  };
  results.push({
    name: layout ? "with-layout" : "without-layout",
    pass: canonical(native) === canonical(expected),
    nativeUsed: nativeText !== undefined,
  });
}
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
  throw new Error(`${report.failed} workflow layout 4 case(s) differ. See ${join(outDir, "report.json")}`);
}
