import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { extractJsonObject } from "../src/backend/structured-output";
import { balancedObjectNative, extractJsonObjectNative } from "../src/backend/structured-output-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "structured-output-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function attempt(run: () => unknown): string {
  try {
    return JSON.stringify(run()) ?? "undefined";
  } catch (error) {
    return `threw:${error instanceof Error ? error.name : String(error)}`;
  }
}

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_STRUCTURED_OUTPUT_DISABLED = "1";
  const expected = attempt(run);
  delete process.env.OPENBOT_STRUCTURED_OUTPUT_DISABLED;
  const native = attempt(run);
  process.env.OPENBOT_STRUCTURED_OUTPUT_DISABLED = "1";
  const fallback = attempt(run);
  delete process.env.OPENBOT_STRUCTURED_OUTPUT_DISABLED;
  const pass = expected === native && expected === fallback;
  results.push({ name, pass });
}

const cases: readonly string[] = [
  '{"a":1}',
  '```json\n{"a":1}\n```',
  '```\n{"a":1}\n```',
  '```JSON\n{"a":1}\n```',
  'Here is the result: {"a": {"b": 2}} done',
  'pre {"a": "} {"} post',
  '{"a":"b\\"c{}"}',
  "[1,2]",
  '{"a":}',
  "",
  '{"a":1} trailing',
  '{"a":{"b":[1,2,{"c":null}]},"d":true}',
  '{"a":1,"a":2}',
  '{"a":9007199254740993}',
  '{"a":1e999}',
  '{"a":"\\ud800"}',
  '{"a":"café"}',
  '```json\n\n{"a":1}\n\n```',
  '{"a": {"b":1}',
  '{"a":"\\\\"}',
  "no json here",
  '{"a":1} {"b":2}',
  'x {"a":1} y {"b":2}',
  '````json\n{"a":1}\n````',
  '```json{"a":1}```',
];

for (const [index, response] of cases.entries()) {
  compare(`extract-${index}`, () => extractJsonObject(response));
}

delete process.env.OPENBOT_STRUCTURED_OUTPUT_DISABLED;
results.push({
  name: "direct-object",
  pass: JSON.stringify(extractJsonObjectNative('{"a":1}')) === '{"a":1}',
});
results.push({
  name: "direct-null",
  pass: extractJsonObjectNative("no json") === null,
});
results.push({
  name: "direct-array-null",
  pass: extractJsonObjectNative("[1,2]") === null,
});
results.push({
  name: "direct-lone-surrogate-fallback",
  pass: extractJsonObjectNative('{"a":"\\ud800"}') === undefined,
});
results.push({
  name: "direct-overflow-fallback",
  pass: extractJsonObjectNative('{"a":1e999}') === undefined,
});
process.env.OPENBOT_STRUCTURED_OUTPUT_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass: extractJsonObjectNative('{"a":1}') === undefined,
});
delete process.env.OPENBOT_STRUCTURED_OUTPUT_DISABLED;

results.push({
  name: "balanced-object",
  pass:
    balancedObjectNative('pre {"a": {"b": "}not end"} } post') === '{"a": {"b": "}not end"} }' &&
    balancedObjectNative("no braces here") === null &&
    balancedObjectNative('{"a":1') === null,
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} structured-output case(s) differ. See ${join(outDir, "report.json")}`);
}
