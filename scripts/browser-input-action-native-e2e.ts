import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { browserInputActionAllNative } from "../src/backend/agent/browser-input-action-native";

function browserInputActionDecision(tool: string, args: Parameters<typeof browserInputActionAllNative>[1]) {
  const native = browserInputActionAllNative(tool, args);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-input-action-native-e2e");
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
  process.env.OPENBOT_BROWSER_INPUT_ACTION_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_BROWSER_INPUT_ACTION_DISABLED;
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
    name: "input-scroll-zero",
    run: () => browserInputActionDecision("scroll", {}),
    native: () => browserInputActionAllNative("scroll", {}),
  },
  {
    name: "input-type-mode-no-target",
    run: () => browserInputActionDecision("type", { mode: "append" }),
    native: () => browserInputActionAllNative("type", { mode: "append" }),
  },
  {
    name: "input-select-option",
    run: () => browserInputActionDecision("select_option", { target: "t1" }),
    native: () => browserInputActionAllNative("select_option", { target: "t1" }),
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
    `${report.failed} browser-input-action-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
