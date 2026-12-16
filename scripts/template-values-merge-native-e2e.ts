import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mergeTemplateValuesNative } from "../src/backend/workflows/template-values-merge-native";

function templateValuesDecision(
  initialNames: readonly string[],
  entries: readonly { name: string; present: boolean; text: string }[],
): Map<string, string> {
  const native = mergeTemplateValuesNative(initialNames, entries);
  if (native !== undefined) return new Map(native);
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "template-values-merge-native-e2e");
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
  process.env.OPENBOT_TEMPLATE_VALUES_MERGE_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_TEMPLATE_VALUES_MERGE_DISABLED;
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
    name: "merge-basic",
    run: () =>
      templateValuesDecision(
        ["a", "b"],
        [
          { name: "a", present: true, text: "1" },
          { name: "b", present: false, text: "" },
        ],
      ),
    native: () =>
      new Map(
        mergeTemplateValuesNative(
          ["a", "b"],
          [
            { name: "a", present: true, text: "1" },
            { name: "b", present: false, text: "" },
          ],
        ) ?? [],
      ),
  },
  {
    name: "merge-new-name",
    run: () => templateValuesDecision([], [{ name: "x", present: true, text: "9" }]),
    native: () => new Map(mergeTemplateValuesNative([], [{ name: "x", present: true, text: "9" }]) ?? []),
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
  throw new Error(
    `${report.failed} template-values-merge-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
