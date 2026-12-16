import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repairFields } from "../src/backend/browser-tool-input";
import { nativeAdapter } from "../src/backend/native-request";

const { repairFieldsAllNative } = nativeAdapter("browser-tool-input/native").api;

const outDir = join(import.meta.dir, "..", ".openbot-build", "repair-fields-native-e2e");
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
    name: "repair-ref-target",
    run: () => repairFields("click", { ref: "3:abc:1" }),
    native: () =>
      repairFieldsAllNative({
        tool: "click",
        fields: { ref: "3:abc:1" },
        repairedMap: { '"3:abc:1"': { kind: "ref", ref: "3:abc:1", revision: 3 } },
        targetTools: [
          "click",
          "type",
          "press",
          "hover",
          "scroll",
          "select_option",
          "set_checked",
          "upload_files",
          "wait_for",
        ],
        waitStates: {},
        targetWaitStates: ["visible", "attached"],
      }),
  },
  {
    name: "repair-type-mode",
    run: () => repairFields("type", { target: "x", clear: true }),
    native: () =>
      repairFieldsAllNative({
        tool: "type",
        fields: { target: "x", clear: true },
        repairedMap: { '"x"': { kind: "css", selector: "x" } },
        targetTools: [
          "click",
          "type",
          "press",
          "hover",
          "scroll",
          "select_option",
          "set_checked",
          "upload_files",
          "wait_for",
        ],
        waitStates: {},
        targetWaitStates: ["visible", "attached"],
      }),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const native = entry.native();
  const wired = entry.run();
  const pass = matches(wired, native);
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
  throw new Error(`${report.failed} repair-fields-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
