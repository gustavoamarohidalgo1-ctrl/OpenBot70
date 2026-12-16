import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boundedScriptValue, cutModelText, cutStringValue } from "../src/backend/model-text-limit";
import { cutEndNative, jsonStringFitNative } from "../src/backend/model-text-limit-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "model-text-limit-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];

function equal(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function compare(name: string, run: () => unknown, direct: () => boolean): void {
  process.env.OPENBOT_MODEL_TEXT_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_MODEL_TEXT_DISABLED;
  const nativeOk = direct();
  const wired = run();
  process.env.OPENBOT_MODEL_TEXT_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_MODEL_TEXT_DISABLED;
  results.push({ name, pass: equal(wired, expected) && equal(fallback, expected) && nativeOk, nativeUsed: nativeOk });
}

const more = (end: number): string => `MORE:${end}`;

compare(
  "cut-fits",
  () => cutModelText("hello", 10, more),
  () => cutEndNative("hello", 10)?.end === -1,
);
compare(
  "cut-exact-limit",
  () => cutModelText("0123456789", 10, more),
  () => cutEndNative("0123456789", 10)?.end === -1,
);
compare(
  "cut-over-by-one",
  () => cutModelText("0123456789a", 10, more),
  () => cutEndNative("0123456789a", 10)?.end === 10,
);
compare(
  "cut-limit-zero",
  () => cutModelText("abc", 0, more),
  () => cutEndNative("abc", 0)?.end === 0,
);
compare(
  "cut-empty-limit-zero",
  () => cutModelText("", 0, more),
  () => cutEndNative("", 0)?.end === -1,
);
compare(
  "cut-long-ascii",
  () => cutModelText("a".repeat(20000), 16000, more),
  () => cutEndNative("a".repeat(20000), 16000)?.end === 16000,
);
compare(
  "cut-escapes",
  () => cutModelText('a"b\\c\nd\te', 5, more),
  () => cutEndNative('a"b\\c\nd\te', 5)?.end === 5,
);
compare(
  "cut-surrogate-gated",
  () => cutModelText(`${"a".repeat(9)}😀${"b".repeat(10)}`, 10, more),
  () => cutEndNative(`${"a".repeat(9)}😀${"b".repeat(10)}`, 10) === undefined,
);
compare(
  "cut-unicode-gated",
  () => cutModelText("café résumé naïve façade", 5, more),
  () => cutEndNative("café résumé naïve façade", 5) === undefined,
);

compare(
  "string-fits",
  () => cutStringValue("hello"),
  () => jsonStringFitNative("hello", 16000) !== undefined,
);
compare(
  "string-long-ascii",
  () => cutStringValue("a".repeat(20000)),
  () => jsonStringFitNative("a".repeat(20000), 16000) === 15998,
);
compare(
  "string-quotes",
  () => cutStringValue(`${'"'.repeat(5000)}${"a".repeat(10000)}`),
  () => jsonStringFitNative(`${'"'.repeat(5000)}${"a".repeat(10000)}`, 16000) !== undefined,
);
compare(
  "string-backslashes",
  () => cutStringValue("\\".repeat(8000)),
  () => jsonStringFitNative("\\".repeat(8000), 16000) !== undefined,
);
compare(
  "string-newlines",
  () => cutStringValue(`${"\n".repeat(9000)}${"x".repeat(5000)}`),
  () => jsonStringFitNative(`${"\n".repeat(9000)}${"x".repeat(5000)}`, 16000) !== undefined,
);
compare(
  "string-control-chars",
  () => cutStringValue("\u0001".repeat(3000)),
  () => jsonStringFitNative("\u0001".repeat(3000), 16000) !== undefined,
);
compare(
  "string-unicode-gated",
  () => cutStringValue("café".repeat(5000)),
  () => jsonStringFitNative("café".repeat(5000), 16000) === undefined,
);
compare(
  "string-emoji-gated",
  () => cutStringValue("😀".repeat(5000)),
  () => jsonStringFitNative("😀".repeat(5000), 16000) === undefined,
);

compare(
  "bounded-undefined",
  () => boundedScriptValue(undefined),
  () => true,
);
compare(
  "bounded-small-object",
  () => boundedScriptValue({ a: 1 }),
  () => true,
);
compare(
  "bounded-small-string",
  () => boundedScriptValue("hello"),
  () => true,
);
compare(
  "bounded-big-object",
  () => boundedScriptValue({ data: "x".repeat(25000) }),
  () => true,
);
compare(
  "bounded-big-array",
  () => boundedScriptValue(Array.from({ length: 5000 }, (_, i) => i * 7)),
  () => true,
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
  throw new Error(`${report.failed} model text limit case(s) differ. See ${join(outDir, "report.json")}`);
}
