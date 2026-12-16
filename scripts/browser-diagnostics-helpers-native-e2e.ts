import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  actionKeeps,
  advanceCursor,
  boundedDiagnosticText,
  countDiagnosticErrors,
  keepsDiagnostic,
  kindIsNetwork,
  levelIsError,
  newestStart,
  pushRingRemoveCount,
  tailStart,
} from "../src/backend/browser-diagnostics";
import {
  operations as browserDiagnosticsOps,
  keepsDiagnosticNative,
  levelIsErrorNative,
} from "../src/backend/browser-diagnostics-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-diagnostics-helpers-native-e2e");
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
  process.env.OPENBOT_BROWSER_DIAGNOSTICS_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_BROWSER_DIAGNOSTICS_DISABLED;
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
    name: "newest-some",
    run: () => newestStart(10, 3, 5),
    native: () => browserDiagnosticsOps.newestStartNative(10, 3, 5),
  },
  {
    name: "newest-capped",
    run: () => newestStart(10, 9, 4),
    native: () => browserDiagnosticsOps.newestStartNative(10, 9, 4),
  },
  {
    name: "newest-none",
    run: () => newestStart(10, 0, 4),
    native: () => browserDiagnosticsOps.newestStartNative(10, 0, 4),
  },
  {
    name: "newest-over-length",
    run: () => newestStart(2, 9, 9),
    native: () => browserDiagnosticsOps.newestStartNative(2, 9, 9),
  },
  {
    name: "ring-remove",
    run: () => pushRingRemoveCount(11, 10),
    native: () => browserDiagnosticsOps.pushRingRemoveNative(11, 10),
  },
  {
    name: "ring-keep",
    run: () => pushRingRemoveCount(5, 10),
    native: () => browserDiagnosticsOps.pushRingRemoveNative(5, 10),
  },
  {
    name: "bounded-short",
    run: () => boundedDiagnosticText("abc", 10),
    native: () => browserDiagnosticsOps.boundedTextNative("abc", 10),
  },
  {
    name: "bounded-long",
    run: () => boundedDiagnosticText("abcdefghij", 4),
    native: () => browserDiagnosticsOps.boundedTextNative("abcdefghij", 4),
  },
  {
    name: "bounded-exact",
    run: () => boundedDiagnosticText("abcd", 4),
    native: () => browserDiagnosticsOps.boundedTextNative("abcd", 4),
  },
  {
    name: "errors-count",
    run: () => countDiagnosticErrors(["error", "info", "error", "warning"]),
    native: () => browserDiagnosticsOps.errorCountNative(["error", "info", "error", "warning"]),
  },
  {
    name: "errors-empty",
    run: () => countDiagnosticErrors([]),
    native: () => browserDiagnosticsOps.errorCountNative([]),
  },
  {
    name: "cursor-advance",
    run: () => advanceCursor(3, 9),
    native: () => browserDiagnosticsOps.advanceCursorNative(3, 9),
  },
  {
    name: "cursor-hold",
    run: () => advanceCursor(9, 3),
    native: () => browserDiagnosticsOps.advanceCursorNative(9, 3),
  },
  {
    name: "keeps-network-info",
    run: () => keepsDiagnostic("network", "info"),
    native: () => keepsDiagnosticNative("network", "info"),
  },
  {
    name: "keeps-console-error",
    run: () => keepsDiagnostic("console", "error"),
    native: () => keepsDiagnosticNative("console", "error"),
  },
  {
    name: "action-keeps-error",
    run: () => actionKeeps("error", undefined),
    native: () => browserDiagnosticsOps.actionKeepsNative("error", null),
  },
  {
    name: "action-keeps-success-detail",
    run: () => actionKeeps("success", "note"),
    native: () => browserDiagnosticsOps.actionKeepsNative("success", "note"),
  },
  {
    name: "action-drops-success",
    run: () => actionKeeps("success", undefined),
    native: () => browserDiagnosticsOps.actionKeepsNative("success", null),
  },
  {
    name: "tail-overflow",
    run: () => tailStart(100, 20),
    native: () => browserDiagnosticsOps.tailStartNative(100, 20),
  },
  {
    name: "tail-inside",
    run: () => tailStart(5, 20),
    native: () => browserDiagnosticsOps.tailStartNative(5, 20),
  },
  {
    name: "level-error",
    run: () => levelIsError("error"),
    native: () => levelIsErrorNative("error"),
  },
  {
    name: "level-info",
    run: () => levelIsError("info"),
    native: () => levelIsErrorNative("info"),
  },
  {
    name: "kind-network",
    run: () => kindIsNetwork("network"),
    native: () => browserDiagnosticsOps.kindIsNetworkNative("network"),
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
  throw new Error(`${report.failed} browser-diagnostics-helpers case(s) differ. See ${join(outDir, "report.json")}`);
}
