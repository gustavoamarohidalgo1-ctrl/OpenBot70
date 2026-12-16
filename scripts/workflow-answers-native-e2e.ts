import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkflowAnswerField, WorkflowNode } from "@openbot/contracts/ipc";
import {
  agentAnswerAsk,
  answerFixAsk,
  answerProblemNames,
  modelAnswerAsk,
  toolAnswerFixAsk,
  withRunAnswerSpec,
  workflowAnswerJsonSchema,
} from "../src/backend/workflows/workflow-answers";
import {
  withRunAnswerSpecNative,
  workflowAnswerSchemaNative,
  operations as workflowAnswersOps,
} from "../src/backend/workflows/workflow-answers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "workflow-answers-native-e2e");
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

const fields: WorkflowAnswerField[] = [
  { name: "title", type: "text", labels: [], optional: false },
  { name: "count", type: "number", labels: [], optional: true },
  { name: "level", type: "integer", labels: [], optional: false },
  { name: "ok", type: "yes/no", labels: [], optional: true },
  { name: "tags", type: "list", labels: [], optional: false },
  { name: "color", type: "choice", labels: ["red", "blue"], optional: true },
];

const problems = [
  { name: "title", problem: "missing" as const },
  { name: "tags", problem: "type" as const },
];

interface WiredOutcome {
  schema: unknown;
  modelAsk: string;
  agentAsk: string;
  toolFix: string;
  fix: string;
  names: string;
  emptyNames: string;
}

function wiredRun(): WiredOutcome {
  delete process.env.OPENBOT_WORKFLOW_ANSWERS_DISABLED;
  return {
    schema: workflowAnswerJsonSchema(fields),
    modelAsk: modelAnswerAsk(fields),
    agentAsk: agentAnswerAsk(fields),
    toolFix: toolAnswerFixAsk(fields, problems),
    fix: answerFixAsk(fields, problems),
    names: answerProblemNames(problems),
    emptyNames: answerProblemNames([]),
  };
}

const wiredActual = wiredRun();
record(
  "wired:builders",
  same(wiredActual.schema, {
    type: "object",
    properties: {
      title: { type: "string" },
      count: { type: "number" },
      level: { type: "integer" },
      ok: { type: "boolean" },
      tags: { type: "array", items: { type: "string" } },
      color: { type: "string", enum: ["red", "blue"] },
    },
    required: ["title", "level", "tags"],
    additionalProperties: false,
  }) &&
    wiredActual.modelAsk.includes("Answer with only one JSON object") &&
    wiredActual.agentAsk.includes("openbot.workflow_answer") &&
    wiredActual.toolFix.includes("Call workflow_answer again") &&
    wiredActual.fix.includes("Send only the corrected JSON object") &&
    wiredActual.names === "title, tags" &&
    wiredActual.emptyNames === "",
  true,
);

const typedCases: Array<{ flags: boolean[]; expected: boolean }> = [
  { flags: [], expected: false },
  { flags: [true, true], expected: false },
  { flags: [true, false], expected: true },
  { flags: [false], expected: true },
];

for (const entry of typedCases) {
  const native = workflowAnswersOps.hasTypedAnswerSourceNative(entry.flags);
  record(`typed:${entry.flags.join(",")}`, native === entry.expected, native !== undefined);
}

function nodeOf(kind: WorkflowNode["kind"], fields: WorkflowNode["fields"]): WorkflowNode {
  return { id: "n1", kind, at: { x: 0, y: 0 }, fields };
}

const baseNode = nodeOf("agent", { task: "hi", answer: "old" });
const specNode = nodeOf("agent", { answer: "new spec" });
const bareRunNode = nodeOf("agent", {});
const otherKindNode = nodeOf("prompt", { answer: "x" });

interface SpecOutcome {
  replaced: WorkflowNode["fields"];
  stripped: WorkflowNode["fields"];
  missing: WorkflowNode["fields"];
  mismatch: WorkflowNode["fields"];
}

function specRun(): SpecOutcome {
  delete process.env.OPENBOT_WORKFLOW_ANSWERS_DISABLED;
  return {
    replaced: withRunAnswerSpec(baseNode, specNode).fields,
    stripped: withRunAnswerSpec(baseNode, bareRunNode).fields,
    missing: withRunAnswerSpec(baseNode, undefined).fields,
    mismatch: withRunAnswerSpec(baseNode, otherKindNode).fields,
  };
}

const specActual = specRun();
record(
  "wired:run-spec",
  same(specActual, {
    replaced: { task: "hi", answer: "new spec" },
    stripped: { task: "hi" },
    missing: { task: "hi", answer: "old" },
    mismatch: { task: "hi", answer: "old" },
  }),
  true,
);

const directSpec = withRunAnswerSpecNative(baseNode, specNode, "answer");
record("spec:direct", same(directSpec?.fields, { task: "hi", answer: "new spec" }), directSpec !== undefined);

process.env.OPENBOT_WORKFLOW_ANSWERS_DISABLED = "1";
let disabledThrows = false;
try {
  modelAnswerAsk(fields);
} catch {
  disabledThrows = true;
}
const disabledNative = workflowAnswersOps.hasTypedAnswerSourceNative([false]);
delete process.env.OPENBOT_WORKFLOW_ANSWERS_DISABLED;
record("disabled:native-required", disabledThrows && disabledNative === undefined, true);
record("schema:invalid-fields", workflowAnswerSchemaNative([]) !== undefined, true);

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
  throw new Error(`${report.failed} workflow answer case(s) differ. See ${join(outDir, "report.json")}`);
}
