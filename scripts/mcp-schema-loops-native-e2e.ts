import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasSchemaLoop } from "../src/backend/mcp-schema-loops";
import { hasSchemaLoopNative } from "../src/backend/mcp-schema-loops-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "mcp-schema-loops-native-e2e");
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

interface LoopCase {
  readonly name: string;
  readonly schema: unknown;
  readonly nativeExpected: boolean;
}

type DeepNode = { type: string } | { properties: { a: DeepNode } };

function deepChain(depth: number): DeepNode {
  let node: DeepNode = { type: "string" };
  for (let index = 0; index < depth; index += 1) {
    node = { properties: { a: node } };
  }
  return node;
}

const cases: LoopCase[] = [
  { name: "self-reference", schema: { $ref: "#" }, nativeExpected: true },
  {
    name: "direct-definitions-loop",
    schema: {
      definitions: { node: { type: "object", properties: { next: { $ref: "#/definitions/node" } } } },
      $ref: "#/definitions/node",
    },
    nativeExpected: true,
  },
  {
    name: "mutual-references",
    schema: {
      definitions: {
        a: { properties: { b: { $ref: "#/definitions/b" } } },
        b: { properties: { a: { $ref: "#/definitions/a" } } },
      },
      $ref: "#/definitions/a",
    },
    nativeExpected: true,
  },
  {
    name: "diamond-no-loop",
    schema: {
      definitions: { leaf: { type: "string" } },
      properties: { x: { $ref: "#/definitions/leaf" }, y: { $ref: "#/definitions/leaf" } },
    },
    nativeExpected: true,
  },
  { name: "recursive-ref-key", schema: { $recursiveRef: "#" }, nativeExpected: true },
  { name: "dynamic-ref-key", schema: { $dynamicRef: "#" }, nativeExpected: true },
  { name: "recursive-ref-nonstring", schema: { $recursiveRef: 5 }, nativeExpected: true },
  {
    name: "data-keys-ignored",
    schema: { default: { $ref: "#" }, const: { $ref: "#" }, enum: [{ $ref: "#" }], examples: [{ $ref: "#" }] },
    nativeExpected: true,
  },
  {
    name: "schema-map-loop",
    schema: { properties: { x: { properties: { y: { $ref: "#/properties/x" } } } } },
    nativeExpected: true,
  },
  {
    name: "array-index-pointer",
    schema: { allOf: [{ type: "string" }, { $ref: "#/allOf/0" }] },
    nativeExpected: true,
  },
  {
    name: "array-target-not-record",
    schema: { allOf: [{ properties: { z: { $ref: "#/allOf" } } }] },
    nativeExpected: true,
  },
  {
    name: "escaped-slash-token",
    schema: {
      definitions: { "a/b": { properties: { s: { $ref: "#/definitions/a~1b" } } } },
      $ref: "#/definitions/a~1b",
    },
    nativeExpected: true,
  },
  {
    name: "percent-encoded-token",
    schema: {
      definitions: { "a b": { properties: { s: { $ref: "#/definitions/a%20b" } } } },
      $ref: "#/definitions/a%20b",
    },
    nativeExpected: true,
  },
  { name: "missing-ref", schema: { $ref: "#/definitions/nope" }, nativeExpected: true },
  { name: "external-ref", schema: { $ref: "https://example.com/x.json" }, nativeExpected: true },
  {
    name: "ref-to-nonrecord",
    schema: { definitions: { x: "str" }, $ref: "#/definitions/x" },
    nativeExpected: true,
  },
  { name: "string-root", schema: "str", nativeExpected: true },
  { name: "number-root", schema: 42, nativeExpected: true },
  { name: "null-root", schema: null, nativeExpected: true },
  { name: "array-root", schema: [{ $ref: "#" }], nativeExpected: true },
  { name: "plain-schema", schema: { type: "object", properties: { a: { type: "string" } } }, nativeExpected: true },
  { name: "deep-chain-fallback", schema: deepChain(300), nativeExpected: false },
  { name: "nonascii-fallback", schema: { description: "café", $ref: "#" }, nativeExpected: false },
];

for (const entry of cases) {
  process.env.OPENBOT_MCP_SCHEMA_LOOPS_DISABLED = "1";
  const expected = hasSchemaLoop(entry.schema);
  delete process.env.OPENBOT_MCP_SCHEMA_LOOPS_DISABLED;
  const native = hasSchemaLoopNative(entry.schema);
  record(
    entry.name,
    hasSchemaLoop(entry.schema) === expected && (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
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
  throw new Error(`${report.failed} mcp schema loop case(s) differ. See ${join(outDir, "report.json")}`);
}
