import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  boundedJsonExceedsNative,
  jsonStringLengthNative,
  stringifiedExceedsNative,
} from "../src/backend/model-text-cut-native";
import { boundedJsonExceeds, cutStringValue, jsonStringLength } from "../src/backend/model-text-limit";

const outDir = join(import.meta.dir, "..", ".openbot-build", "model-text-cut-native-e2e");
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
  process.env.OPENBOT_MODEL_TEXT_CUT_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_MODEL_TEXT_CUT_DISABLED;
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
    name: "short-string",
    run: () => cutStringValue("short") !== null,
    native: () => stringifiedExceedsNative("short", 16000),
  },
  {
    name: "quoted-string",
    run: () => cutStringValue('with "quotes" and \\slash') !== null,
    native: () => stringifiedExceedsNative('with "quotes" and \\slash', 16000),
  },
  {
    name: "long-string",
    run: () => cutStringValue("x".repeat(17000)) !== null,
    native: () => stringifiedExceedsNative("x".repeat(17000), 16000),
  },
  {
    name: "json-length-quotes",
    run: () => jsonStringLength('a"b\\c\nd'),
    native: () => jsonStringLengthNative('a"b\\c\nd'),
  },
  {
    name: "bounded-json-small",
    run: () => boundedJsonExceeds({ a: 1 }, 16000),
    native: () => boundedJsonExceedsNative({ a: 1 }, 16000),
  },
  {
    name: "bounded-json-long",
    run: () => boundedJsonExceeds(["x".repeat(17000)], 16000),
    native: () => boundedJsonExceedsNative(["x".repeat(17000)], 16000),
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
  throw new Error(`${report.failed} model-text-cut-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
