import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { advertisedJsonSchema } from "../src/backend/agent/advertised-json-schema";
import { advertisedJsonSchemaNative } from "../src/backend/agent/advertised-json-schema-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "advertised-json-schema-native-e2e");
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

const zodCases: Array<{ name: string; schema: z.ZodType; nativeExpected: boolean }> = [
  {
    name: "constrained-strings",
    schema: z.object({ name: z.string().min(1).max(50), bio: z.string().regex(/^a/u) }),
    nativeExpected: true,
  },
  {
    name: "numbers",
    schema: z.object({ count: z.number().int().min(0).max(10), ratio: z.number(), step: z.number().multipleOf(2) }),
    nativeExpected: true,
  },
  {
    name: "array-and-enum",
    schema: z.object({
      tags: z
        .array(z.enum(["a", "b"]))
        .min(1)
        .max(5),
      mode: z.enum(["x", "y"]),
    }),
    nativeExpected: true,
  },
  {
    name: "nested-optional",
    schema: z.object({ user: z.object({ id: z.string(), admin: z.boolean().optional() }), active: z.boolean() }),
    nativeExpected: true,
  },
  {
    name: "strict-object",
    schema: z.strictObject({ a: z.string(), b: z.number() }),
    nativeExpected: true,
  },
  {
    name: "literal-union",
    schema: z.object({ choice: z.union([z.literal("a"), z.literal("b")]), fixed: z.literal("only") }),
    nativeExpected: true,
  },
  {
    name: "tagged-union",
    schema: z.union([
      z.strictObject({ kind: z.literal("cat"), meows: z.boolean() }),
      z.strictObject({ kind: z.literal("dog"), barkVolume: z.number() }),
    ]),
    nativeExpected: true,
  },
  {
    name: "plain-union",
    schema: z.union([z.string(), z.number(), z.boolean()]),
    nativeExpected: true,
  },
  {
    name: "defaults",
    schema: z.object({ level: z.number().default(3), label: z.string().default("hi") }),
    nativeExpected: true,
  },
  {
    name: "array-of-objects",
    schema: z.object({ scores: z.array(z.object({ k: z.string(), v: z.number() })) }),
    nativeExpected: true,
  },
  {
    name: "nonascii-default-fallback",
    schema: z.object({ label: z.string().default("café") }),
    nativeExpected: false,
  },
];

for (const entry of zodCases) {
  const jsonSchema = z.toJSONSchema(entry.schema, { target: "draft-7", unrepresentable: "any" });
  process.env.OPENBOT_ADVERTISED_SCHEMA_DISABLED = "1";
  const expected = advertisedJsonSchema(entry.schema);
  delete process.env.OPENBOT_ADVERTISED_SCHEMA_DISABLED;
  const native = advertisedJsonSchemaNative(jsonSchema);
  record(
    `zod:${entry.name}`,
    same(advertisedJsonSchema(entry.schema), expected) &&
      (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

interface DirectCase {
  readonly name: string;
  readonly input: unknown;
  readonly expected: unknown;
}

const directCases: DirectCase[] = [
  {
    name: "validation-keys-removed",
    input: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        a: { type: "string", pattern: "^x", minLength: 2, default: "hi", examples: ["x"] },
        b: { type: "integer", minimum: 0 },
      },
      required: ["a"],
      additionalProperties: false,
    },
    expected: {
      type: "object",
      properties: {
        a: { type: "string", default: "hi", examples: ["x"] },
        b: { type: "integer" },
      },
      required: ["a"],
      additionalProperties: false,
    },
  },
  {
    name: "anyof-dedup-unwrap",
    input: { anyOf: [{ type: "string" }, { type: "string" }] },
    expected: { type: "string" },
  },
  {
    name: "anyof-bare-flatten",
    input: { anyOf: [{ anyOf: [{ type: "string" }, { type: "number" }] }, { type: "boolean" }] },
    expected: { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }] },
  },
  {
    name: "anyof-single-unwrap-with-sibling",
    input: { title: "T", anyOf: [{ type: "string", minLength: 2 }] },
    expected: { type: "string", title: "T" },
  },
  {
    name: "anyof-single-nonobject-branch",
    input: { anyOf: [5] },
    expected: { anyOf: [5] },
  },
  {
    name: "tagged-merge",
    input: {
      oneOf: [
        {
          type: "object",
          properties: { kind: { const: "a" }, shared: { type: "string" }, onlyA: { type: "string" } },
          required: ["kind", "shared"],
          additionalProperties: false,
        },
        {
          type: "object",
          properties: { kind: { const: "b" }, shared: { type: "number" }, onlyB: { type: "boolean" } },
          required: ["kind"],
          additionalProperties: false,
        },
      ],
    },
    expected: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["a", "b"] },
        shared: { anyOf: [{ type: "string" }, { type: "number" }] },
        onlyA: { type: "string" },
        onlyB: { type: "boolean" },
      },
      required: ["kind"],
      additionalProperties: false,
    },
  },
  {
    name: "tagged-merge-with-sibling-keys",
    input: {
      title: "T",
      oneOf: [
        {
          type: "object",
          properties: { kind: { const: "a" }, x: { type: "string" } },
          required: ["kind", "x"],
          additionalProperties: false,
        },
        {
          type: "object",
          properties: { kind: { const: "b" }, y: { type: "number" } },
          required: ["kind"],
          additionalProperties: false,
        },
      ],
    },
    expected: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["a", "b"] },
        x: { type: "string" },
        y: { type: "number" },
      },
      required: ["kind"],
      additionalProperties: false,
      title: "T",
    },
  },
  {
    name: "tagged-same-value-no-merge",
    input: {
      oneOf: [
        { type: "object", properties: { k: { const: "a" }, x: { type: "string" } } },
        { type: "object", properties: { k: { const: "a" }, y: { type: "string" } } },
      ],
    },
    expected: {
      oneOf: [
        { type: "object", properties: { k: { const: "a" }, x: { type: "string" } } },
        { type: "object", properties: { k: { const: "a" }, y: { type: "string" } } },
      ],
    },
  },
  {
    name: "non-object-branch-no-merge",
    input: {
      oneOf: [{ type: "object", properties: { k: { const: "a" } } }, { type: "string" }],
    },
    expected: {
      oneOf: [{ type: "object", properties: { k: { const: "a" } } }, { type: "string" }],
    },
  },
  {
    name: "definitions-maps",
    input: {
      $defs: { s: { type: "string", minLength: 1, maxLength: 9 } },
      definitions: { n: { type: "number", minimum: 0 } },
      type: "object",
      properties: { a: { $ref: "#/definitions/n" } },
    },
    expected: {
      $defs: { s: { type: "string" } },
      definitions: { n: { type: "number" } },
      type: "object",
      properties: { a: { $ref: "#/definitions/n" } },
    },
  },
  {
    name: "value-keys-retained-verbatim",
    input: {
      type: "object",
      properties: {
        a: {
          type: "string",
          default: { pattern: "keep", minLength: 3 },
          examples: [{ minimum: 1 }],
          const: { maxLength: 2 },
        },
      },
    },
    expected: {
      type: "object",
      properties: {
        a: {
          type: "string",
          default: { pattern: "keep", minLength: 3 },
          examples: [{ minimum: 1 }],
          const: { maxLength: 2 },
        },
      },
    },
  },
  {
    name: "pattern-properties-map",
    input: { patternProperties: { "^x": { type: "string", pattern: "y" } } },
    expected: { patternProperties: { "^x": { type: "string" } } },
  },
];

for (const entry of directCases) {
  const native = advertisedJsonSchemaNative(entry.input);
  record(`direct:${entry.name}`, same(native, entry.expected), native !== undefined);
}

record("direct:string-input-undefined", advertisedJsonSchemaNative("text") === undefined, false);
record("direct:array-input-undefined", advertisedJsonSchemaNative([1, 2]) === undefined, false);
record("direct:null-input-undefined", advertisedJsonSchemaNative(null) === undefined, false);
record(
  "direct:nonascii-undefined",
  advertisedJsonSchemaNative({ type: "object", properties: { a: { type: "string", default: "café" } } }) === undefined,
  false,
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
  throw new Error(`${report.failed} advertised schema case(s) differ. See ${join(outDir, "report.json")}`);
}
