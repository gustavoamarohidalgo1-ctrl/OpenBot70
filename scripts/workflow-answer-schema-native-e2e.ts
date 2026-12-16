import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { WorkflowAnswerField } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { browserToolsPrimer } from "../src/backend/agent/tool-catalog";
import { browserToolsPrimerNative } from "../src/backend/agent/tool-discovery-native";
import { createAsciiRequest } from "../src/backend/native-ascii-request";

const { answerValueSchemaAllNative } = createAsciiRequest("openbot_answer_schema", () =>
  resolve(import.meta.dirname, "../native/target/release"),
).operations("workflows/answer-schema");

import { operations as workflowAnswersOps } from "../src/backend/workflows/workflow-answers-native";

function unwrappedAnswer(fields: readonly WorkflowAnswerField[], record: DynamicRecord): DynamicRecord {
  const native = workflowAnswersOps.unwrappedAnswerNative.document<DynamicRecord>(
    "object",
    fields.map((field) => field.name),
    record,
  );
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const choiceField: WorkflowAnswerField = { name: "color", type: "choice", labels: ["red", "blue"], optional: false };
const listField: WorkflowAnswerField = { name: "tags", type: "list", labels: [], optional: false };
const yesNoField: WorkflowAnswerField = { name: "ok", type: "yes/no", labels: [], optional: false };
const nameField: WorkflowAnswerField = { name: "name", type: "text", labels: [], optional: false };

function answerValueSchemaDecision(field: WorkflowAnswerField): DynamicRecord {
  const native = answerValueSchemaAllNative(field.type, field.labels);
  if (native !== undefined && native !== null) return native;
  throw new Error("Native operation is unavailable.");
}

function answerValueSchema(field: WorkflowAnswerField): DynamicRecord {
  const native = workflowAnswersOps.answerValueSchemaNative.document<DynamicRecord>("object", field);
  if (native !== undefined) return native;
  return answerValueSchemaDecision(field);
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "workflow-answer-schema-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(
  results,
  "schema-choice",
  parsed(workflowAnswersOps.answerValueSchemaNative({ name: "color", type: "choice", labels: ["red", "blue"] })),
  answerValueSchema(choiceField),
);
push(
  results,
  "schema-list",
  parsed(workflowAnswersOps.answerValueSchemaNative({ name: "tags", type: "list" })),
  answerValueSchema(listField),
);
push(
  results,
  "schema-yesno",
  parsed(workflowAnswersOps.answerValueSchemaNative({ name: "ok", type: "yes/no" })),
  answerValueSchema(yesNoField),
);
push(
  results,
  "unwrapped-wrapped",
  parsed(workflowAnswersOps.unwrappedAnswerNative(["name"], { answer: { name: "Ada" } })),
  unwrappedAnswer([nameField], { answer: { name: "Ada" } }),
);
push(
  results,
  "unwrapped-plain",
  parsed(workflowAnswersOps.unwrappedAnswerNative(["name"], { name: "Ada" })),
  unwrappedAnswer([nameField], { name: "Ada" }),
);

const primer = browserToolsPrimer();
push(
  results,
  "browser-primer",
  parsed(
    browserToolsPrimerNative({
      callNote: primer.call,
      tools: primer.tools,
      guidance: primer.guidance,
    }),
  ),
  primer,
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
  throw new Error(`${report.failed} workflow answer schema case(s) differ. See ${join(outDir, "report.json")}`);
}
