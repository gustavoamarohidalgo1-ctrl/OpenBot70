import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { nullStructuredItemPaths, withSchemaTypes } from "../src/backend/agent/schema-typed-arguments";
import {
  nullStructuredItemPathsNative,
  withSchemaTypesNative,
} from "../src/backend/agent/schema-typed-arguments-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "schema-typed-arguments-native-e2e");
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

interface TypedCase {
  readonly name: string;
  readonly args: DynamicRecord;
  readonly schema: DynamicRecord;
  readonly nativeExpected: boolean;
}

const typedCases: TypedCase[] = [
  {
    name: "scalars",
    args: { count: "42", ratio: "0.5", name: "x", flag: "true", maybe: "null" },
    schema: {
      type: "object",
      properties: {
        count: { type: "integer" },
        ratio: { type: "number" },
        name: { type: "string" },
        flag: { type: "boolean" },
        maybe: { type: ["string", "null"] },
      },
    },
    nativeExpected: true,
  },
  {
    name: "null-type-only",
    args: { maybe: "null", word: "null" },
    schema: { type: "object", properties: { maybe: { type: "null" }, word: { type: "string" } } },
    nativeExpected: true,
  },
  {
    name: "unsafe-integer-stays-text",
    args: { count: "9007199254740993", safe: "9007199254740991" },
    schema: { type: "object", properties: { count: { type: "integer" }, safe: { type: "integer" } } },
    nativeExpected: true,
  },
  {
    name: "float-text-integer-only-stays",
    args: { a: "1.5", b: "2.0" },
    schema: { type: "object", properties: { a: { type: "integer" }, b: { type: "integer" } } },
    nativeExpected: true,
  },
  {
    name: "number-formats",
    args: { a: "01", b: "1.", c: ".5", d: "-0.5e+2", e: "1e3", f: "-0", g: " 42 ", h: "0x10" },
    schema: {
      type: "object",
      properties: {
        a: { type: "number" },
        b: { type: "number" },
        c: { type: "number" },
        d: { type: "number" },
        e: { type: "integer" },
        f: { type: "number" },
        g: { type: "integer" },
        h: { type: "number" },
      },
    },
    nativeExpected: true,
  },
  {
    name: "boolean-forms",
    args: { a: "true", b: "false", c: "True", d: " true " },
    schema: {
      type: "object",
      properties: { a: { type: "boolean" }, b: { type: "boolean" }, c: { type: "boolean" }, d: { type: "boolean" } },
    },
    nativeExpected: true,
  },
  {
    name: "array-json-text",
    args: { tags: '["1", "2"]', bad: "[1,", mismatch: '{"a":1}' },
    schema: {
      type: "object",
      properties: {
        tags: { type: "array", items: { type: "integer" } },
        bad: { type: "array", items: { type: "integer" } },
        mismatch: { type: "array" },
      },
    },
    nativeExpected: true,
  },
  {
    name: "object-json-text",
    args: { config: '{"enabled": "true", "level": "3"}', wrong: "[1]" },
    schema: {
      type: "object",
      properties: {
        config: { type: "object", properties: { enabled: { type: "boolean" }, level: { type: "integer" } } },
        wrong: { type: "object" },
      },
    },
    nativeExpected: true,
  },
  {
    name: "nested-array-items",
    args: { matrix: [["1", "x"], ["2"]] },
    schema: {
      type: "object",
      properties: { matrix: { type: "array", items: { type: "array", items: { type: "integer" } } } },
    },
    nativeExpected: true,
  },
  {
    name: "array-without-items-schema",
    args: { list: ["1", "true", null, 5] },
    schema: { type: "object", properties: { list: { type: "array" } } },
    nativeExpected: true,
  },
  {
    name: "additional-false-keeps-unknown",
    args: { known: "42", extra: "42" },
    schema: {
      type: "object",
      properties: { known: { type: "integer" } },
      additionalProperties: false,
    },
    nativeExpected: true,
  },
  {
    name: "additional-schema-converts-unknown",
    args: { known: "42", extra: "42" },
    schema: {
      type: "object",
      properties: { known: { type: "integer" } },
      additionalProperties: { type: "number" },
    },
    nativeExpected: true,
  },
  {
    name: "no-properties-no-additional",
    args: { anything: "42", nested: { deep: "42" } },
    schema: { type: "object" },
    nativeExpected: true,
  },
  {
    name: "empty-schema",
    args: { a: "42", b: ["1"] },
    schema: {},
    nativeExpected: true,
  },
  {
    name: "anyof-scalar",
    args: { v: "true", n: "42", s: "keep" },
    schema: {
      type: "object",
      properties: {
        v: { anyOf: [{ type: "integer" }, { type: "boolean" }] },
        n: { oneOf: [{ type: "integer" }, { type: "boolean" }] },
        s: { anyOf: [{ type: "integer" }, { type: "boolean" }] },
      },
    },
    nativeExpected: true,
  },
  {
    name: "anyof-object-branches",
    args: { item: { a: "1.5", b: "true", c: "x" } },
    schema: {
      type: "object",
      properties: {
        item: {
          anyOf: [
            { type: "object", properties: { a: { type: "number" } } },
            { type: "object", properties: { b: { type: "boolean" } } },
          ],
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "type-array",
    args: { a: "42", b: "null", c: "word" },
    schema: {
      type: "object",
      properties: {
        a: { type: ["integer", "null"] },
        b: { type: ["integer", "null"] },
        c: { type: ["integer", "string"] },
      },
    },
    nativeExpected: true,
  },
  {
    name: "already-typed-values",
    args: { n: 7, b: true, z: null, arr: ["1"], obj: { k: "9" } },
    schema: {
      type: "object",
      properties: {
        n: { type: "integer" },
        b: { type: "boolean" },
        z: { type: "string" },
        arr: { type: "array", items: { type: "integer" } },
        obj: { type: "object", properties: { k: { type: "integer" } } },
      },
    },
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    args: { name: "café", count: "42" },
    schema: { type: "object", properties: { name: { type: "string" }, count: { type: "integer" } } },
    nativeExpected: false,
  },
];

for (const entry of typedCases) {
  process.env.OPENBOT_SCHEMA_TYPED_DISABLED = "1";
  const expected = withSchemaTypes(entry.args, entry.schema);
  const expectedPaths = nullStructuredItemPaths(entry.args, entry.schema);
  delete process.env.OPENBOT_SCHEMA_TYPED_DISABLED;
  const native = withSchemaTypesNative(entry.args, entry.schema);
  const nativePaths = nullStructuredItemPathsNative(entry.args, entry.schema);
  record(
    `typed:${entry.name}`,
    same(withSchemaTypes(entry.args, entry.schema), expected) &&
      (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
  record(
    `nullpaths:${entry.name}`,
    same(nullStructuredItemPaths(entry.args, entry.schema), expectedPaths) &&
      (entry.nativeExpected ? same(nativePaths, expectedPaths) : nativePaths === undefined),
    nativePaths !== undefined,
  );
}

const nullCases: TypedCase[] = [
  {
    name: "object-and-array-nulls",
    args: { addr: null, tags: null, name: null, count: null },
    schema: {
      type: "object",
      properties: {
        addr: { type: "object", properties: { city: { type: "string" } } },
        tags: { type: "array", items: { type: "string" } },
        name: { type: ["string", "null"] },
        count: { type: "integer" },
      },
    },
    nativeExpected: true,
  },
  {
    name: "array-item-nulls",
    args: { list: [null, { city: null }, { city: "x" }, null] },
    schema: {
      type: "object",
      properties: {
        list: {
          type: "array",
          items: { type: "object", properties: { city: { type: "string" } } },
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "deep-paths",
    args: { a: { b: [{ c: null }, { c: { d: null } }] } },
    schema: {
      type: "object",
      properties: {
        a: {
          type: "object",
          properties: {
            b: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  c: { type: "object", properties: { d: { type: "array", items: { type: "string" } } } },
                },
              },
            },
          },
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "unknown-property-null-ignored",
    args: { known: { inner: null }, mystery: null },
    schema: {
      type: "object",
      properties: { known: { type: "object", properties: { inner: { type: "array" } } } },
      additionalProperties: false,
    },
    nativeExpected: true,
  },
  {
    name: "nullable-items-exempt",
    args: { list: [null, "x"], pair: [null] },
    schema: {
      type: "object",
      properties: {
        list: { type: "array", items: { type: ["string", "null"] } },
        pair: { type: "array", items: { type: "object" } },
      },
    },
    nativeExpected: true,
  },
  {
    name: "anyof-items-null",
    args: { list: [null, { a: null }] },
    schema: {
      type: "object",
      properties: {
        list: {
          type: "array",
          items: {
            anyOf: [{ type: "object", properties: { a: { type: "array" } } }, { type: "null" }],
          },
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "no-nulls",
    args: { a: "x", list: ["y"] },
    schema: {
      type: "object",
      properties: { a: { type: "string" }, list: { type: "array", items: { type: "string" } } },
    },
    nativeExpected: true,
  },
];

for (const entry of nullCases) {
  process.env.OPENBOT_SCHEMA_TYPED_DISABLED = "1";
  const expectedPaths = nullStructuredItemPaths(entry.args, entry.schema);
  const expectedTyped = withSchemaTypes(entry.args, entry.schema);
  delete process.env.OPENBOT_SCHEMA_TYPED_DISABLED;
  const nativePaths = nullStructuredItemPathsNative(entry.args, entry.schema);
  const native = withSchemaTypesNative(entry.args, entry.schema);
  record(
    `nullpaths:${entry.name}`,
    same(nullStructuredItemPaths(entry.args, entry.schema), expectedPaths) && same(nativePaths, expectedPaths),
    nativePaths !== undefined,
  );
  record(
    `typed:${entry.name}`,
    same(withSchemaTypes(entry.args, entry.schema), expectedTyped) && same(native, expectedTyped),
    native !== undefined,
  );
}

const scalarCheck = withSchemaTypesNative(
  { count: "42", flag: "true", label: "keep" },
  {
    type: "object",
    properties: { count: { type: "integer" }, flag: { type: "boolean" }, label: { type: "string" } },
  },
);
record("direct:scalars", same(scalarCheck, { count: 42, flag: true, label: "keep" }), scalarCheck !== undefined);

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
  throw new Error(`${report.failed} schema-typed case(s) differ. See ${join(outDir, "report.json")}`);
}
