import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-9-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: { name: string; fields: Parameters<typeof acpHelpersOps.printableInputNative>[0]; expected: string }[] = [
  {
    name: "string",
    fields: { isString: true, stringValue: "hello", isNullish: false, stringified: '"hello"', fallback: "hello" },
    expected: "v:hello",
  },
  {
    name: "empty-string",
    fields: { isString: true, stringValue: "", isNullish: false, stringified: '""', fallback: "" },
    expected: "v:",
  },
  {
    name: "nullish",
    fields: { isString: false, stringValue: null, isNullish: true, stringified: null, fallback: "null" },
    expected: "n:",
  },
  {
    name: "object-json",
    fields: {
      isString: false,
      stringValue: null,
      isNullish: false,
      stringified: '{"a":1}',
      fallback: "[object Object]",
    },
    expected: 'v:{"a":1}',
  },
  {
    name: "circular-fallback",
    fields: { isString: false, stringValue: null, isNullish: false, stringified: null, fallback: "[object Object]" },
    expected: "v:[object Object]",
  },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = acpHelpersOps.printableInputNative(entry.fields);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} acp helpers 9 case(s) differ. See ${join(outDir, "report.json")}`);
}
