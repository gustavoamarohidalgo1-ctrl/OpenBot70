import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  decodeArgumentsTextNative,
  pathWordNative,
  repairJsonTextNative,
  trailingClosersNative,
} from "../src/backend/agent/tool-discovery-native";
import { cellValue } from "../src/backend/agent-data/agent-database-host";
import { cellValueNative, evictOldestNative } from "../src/backend/agent-data/agent-database-rules-native";
import { type NativeRecord, nativeAdapter, nativeDocument } from "../src/backend/native-request";
import {
  assertForeignKeysNative,
  latestAppliedVersionNative,
  validateAppliedVersionsNative,
  validateMigrationRegistryNative,
} from "../src/backend/openbot-database-schema-native";
import { newAnswerProblemsNative } from "../src/backend/workflows/workflow-layout-native";

const callNative = nativeAdapter("workflows/workflow-layout");

function repairJsonText(text: string): string {
  const native = repairJsonTextNative(text);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function withoutTrailingClosers(text: string): string[] {
  const native = trailingClosersNative(text);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}
function decodeArgumentsText(text: string): DynamicRecord | null {
  const trimmed = withoutTrailingClosers(text);
  const repaired = repairJsonText(text);
  const trimmedRepaired = trimmed.map(repairJsonText);
  const native = decodeArgumentsTextNative({ text, repaired, trimmed, trimmedRepaired });
  if (native === null) return null;
  const decoded = nativeDocument<DynamicRecord>("object", native);
  if (decoded !== undefined) return decoded;
  throw new Error("Native operation is unavailable.");
}
function pathWord(text: string, start: number): { end: number; path: boolean } {
  const native = pathWordNative(text, start);

  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function stringValue(request: unknown): string | undefined {
  return callNative.select("text", request);
}
function checkMediaNative(fields: NativeRecord<"CheckMediaInput">): string | null | undefined {
  const { op: stepOp, ...rest } = fields;
  const text = stringValue({ op: "checkMedia", opIndex: stepOp, ...rest });
  if (text === undefined) return undefined;
  return text === "null" ? null : text;
}

function checkAgentStepModelNative(fields: NativeRecord<"CheckAgentStepModelInput">): string | null | undefined {
  const { op: stepOp, ...rest } = fields;
  const text = stringValue({ op: "checkAgentStepModel", opIndex: stepOp, ...rest });
  if (text === undefined) return undefined;
  return text === "null" ? null : text;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "database-workflow-checks-native-e2e");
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
  "new-answer-problems",
  parsed(
    newAnswerProblemsNative({
      beforeProblems: [{ code: "template", nodeId: "n1", text: "old problem" }],
      appliedProblems: [
        { code: "template", nodeId: "n1", text: "old problem" },
        { code: "check", nodeId: "n2", text: "bad check" },
      ],
      ids: [["myNode", "n2"]],
    }),
  ),
  { refusal: "Node myNode: bad check", notes: [] },
);
push(
  results,
  "check-agent-step-model",
  checkAgentStepModelNative({
    kind: "agent",
    patch: { model: "gpt-x" },
    op: 3,
    stepModelFields: ["provider", "model", "effort"],
  }),
  "Op 3: an agent step runs on its agent's model, so it has no model. For another model, add an llm step.",
);
push(
  results,
  "check-agent-step-model-ok",
  checkAgentStepModelNative({ kind: "agent", patch: { task: "do it" }, op: 1, stepModelFields: ["provider", "model"] }),
  null,
);
push(
  results,
  "check-media-bad-model",
  checkMediaNative({
    nodeKind: "image",
    op: 2,
    mediaPresent: false,
    mediaShown: "",
    mediaKinds: ["image", "video"],
    modelShown: "unknown-model",
    catalogSource: false,
    mediaKind: "image",
    knownModels: ["img-1", "img-2"],
  }),
  'Op 2: model "unknown-model" cannot make image. Leave out model, or set one of: img-1, img-2.',
);

push(
  results,
  "path-word",
  pathWordNative("cat C:\\Users\\me\\file.txt done", 4),
  pathWord("cat C:\\Users\\me\\file.txt done", 4),
);
push(
  results,
  "decode-arguments",
  decodeArgumentsTextNative({
    text: '{"a": 1}',
    repaired: '{"a": 1}',
    trimmed: [],
    trimmedRepaired: [],
  }),
  decodeArgumentsText('{"a": 1}'),
);

push(
  results,
  "cell-value-text",
  parsed(
    cellValueNative({
      kind: "text",
      byteLength: 0,
      bigintText: "",
      numberValue: null,
      text: "hello world",
      maxCellChars: 5,
    }),
  ),
  cellValue("hello world", 5),
);
push(
  results,
  "cell-value-bigint",
  parsed(
    cellValueNative({
      kind: "bigint",
      byteLength: 0,
      bigintText: "9007199254740993",
      numberValue: null,
      text: "",
      maxCellChars: 10,
    }),
  ),
  cellValue(BigInt("9007199254740993"), 10),
);
push(
  results,
  "evict-oldest",
  parsed(
    evictOldestNative({
      entries: [
        ["a", 300],
        ["b", 100],
        ["c", 200],
      ],
      maxOpen: 2,
    }),
  ),
  ["b"],
);

push(results, "validate-registry-ok", validateMigrationRegistryNative([8, 9, 10], 8), "");
push(
  results,
  "validate-registry-gap",
  validateMigrationRegistryNative([8, 10], 8),
  "OpenBot database migrations must be contiguous from version 8; expected 9.",
);
push(
  results,
  "validate-applied-ok",
  validateAppliedVersionsNative({ versions: [8, 9, 10], baseline: 8, latest: 10 }),
  "",
);
push(
  results,
  "validate-applied-missing",
  validateAppliedVersionsNative({ versions: [8, 10], baseline: 8, latest: 10 }),
  "missing:9",
);
push(results, "latest-applied", latestAppliedVersionNative([3, 8, 9], 8), 9);
push(
  results,
  "assert-foreign-keys-ok",
  parsed(assertForeignKeysNative({ violations: [["t1.fk", 2]], before: [["t1.fk", 2]] })),
  [["t1.fk", 2]],
);
push(
  results,
  "assert-foreign-keys-added",
  assertForeignKeysNative({ violations: [["t1.fk", 5]], before: [["t1.fk", 2]] }),
  "OpenBot database migration produced 3 foreign-key violation(s) in t1.fk.",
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
  throw new Error(`${report.failed} database/workflow check case(s) differ. See ${join(outDir, "report.json")}`);
}
