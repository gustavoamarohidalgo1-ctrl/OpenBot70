import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { WorkflowGraph } from "@openbot/contracts/ipc";
import { createAsciiRequest } from "../src/backend/native-ascii-request";
import { nativeDocument } from "../src/backend/native-request";

const { answerChangedPayloadAllNative } = createAsciiRequest("openbot_answer_changed_payload", () =>
  resolve(import.meta.dirname, "../native/target/release"),
).operations("workflows/answer-changed-payload");

import { runtimeFields } from "../src/backend/workflows/workflow-graph";
import { workflowProjection } from "../src/backend/workflows/workflow-native";
import type { StoredWorkflowStep } from "../src/backend/workflows/workflow-run-store";
import { operations as nativeText } from "../src/backend/workflows/workflow-walk-text-native";

const RESOLVED_SETTINGS = new Set(["provider", "model", "effort", "aspect", "background", "resolution", "duration"]);
function answerChangedPayloadDecision(
  step: StoredWorkflowStep,
  basis: { kind: string; graph?: WorkflowGraph },
  current: WorkflowGraph,
) {
  const now = current.nodes.find((node) => node.id === step.nodeId);
  const before = basis.kind === "run" ? basis.graph?.nodes.find((node) => node.id === step.nodeId) : undefined;
  const keys =
    basis.kind !== "alone" &&
    process.env.OPENBOT_WORKFLOW_WALK_TEXT_DISABLED !== "1" &&
    !process.env.OPENBOT_WORKFLOW_WALK_TEXT_PATH
      ? workflowProjection("answerInputs", {
          nodeId: step.nodeId,
          basisEdges: basis.graph?.edges ?? [],
          currentEdges: current.edges,
        })
      : undefined;
  const projected =
    keys && typeof keys.basis === "string" && typeof keys.current === "string"
      ? { basis: keys.basis, current: keys.current }
      : undefined;
  const built = nativeText.answerChangedPayloadBuildNative({
    step,
    basisKind: basis.kind,
    basisGraph: basis.kind === "alone" ? null : (basis.graph ?? null),
    current,
    nowFields: now ? runtimeFields(now) : null,
    beforeFields: before ? runtimeFields(before) : null,
    projectedBasis: projected?.basis ?? null,
    projectedCurrent: projected?.current ?? null,
    resolvedSettings: [...RESOLVED_SETTINGS],
  });
  const payload = nativeDocument("json", built);
  if (payload === undefined) throw new Error("Native operation is unavailable.");
  if (projected) return payload;
  const native = answerChangedPayloadAllNative(payload);
  return native ? JSON.parse(JSON.stringify(native)) : payload;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "answer-changed-payload-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
}

function withDisabled<T>(run: () => T): T {
  process.env.OPENBOT_ANSWER_CHANGED_PAYLOAD_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_ANSWER_CHANGED_PAYLOAD_DISABLED;
  }
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: Case[] = [
  {
    name: "payload-other-basis",
    run: () =>
      answerChangedPayloadDecision(
        JSON.parse(JSON.stringify({ nodeId: "n1", kind: "agent", settings: null, sources: [] })),
        JSON.parse(JSON.stringify({ kind: "other", graph: { nodes: [], edges: [] } })),
        JSON.parse(JSON.stringify({ nodes: [], edges: [] })),
      ),
    native: () =>
      answerChangedPayloadAllNative({
        step: { nodeId: "n1", kind: "agent", settings: null, sources: [] },
        basisKind: "other",
        settingsNull: true,
        nowPresent: false,
        nowKind: "",
        kindSame: false,
        nowFields: null,
        resolvedSettings: ["provider", "model", "effort", "aspect", "background", "resolution", "duration"],
        inputsBasis: "",
        inputsCurrent: "",
        readsBefore: "",
        readsNow: "",
        beforePresent: false,
        edgesTo: [],
        sources: [],
      }),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = withDisabled(() => entry.run());
  const native = entry.native();
  const wired = entry.run();
  const fallback = withDisabled(() => entry.run());
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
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
  throw new Error(
    `${report.failed} answer-changed-payload-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
