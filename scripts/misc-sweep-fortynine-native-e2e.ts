import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as museDaemonClientOps } from "../src/backend/muse-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-fortynine-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(
  results,
  "turn-failure-model",
  museDaemonClientOps.turnFailureTextNative({
    modelUnavailable: true,
    unexplained: false,
    credentialFailure: false,
    hasApiKey: true,
  }),
  "modelUnavailable",
);
push(
  results,
  "turn-failure-key",
  museDaemonClientOps.turnFailureTextNative({
    modelUnavailable: false,
    unexplained: true,
    credentialFailure: false,
    hasApiKey: true,
  }),
  "savedKey",
);
push(
  results,
  "turn-failure-raw",
  museDaemonClientOps.turnFailureTextNative({
    modelUnavailable: false,
    unexplained: true,
    credentialFailure: true,
    hasApiKey: false,
  }),
  "raw",
);
push(
  results,
  "map-failure-timeout",
  museDaemonClientOps.mapFailureNative({ causeIsError: false, isDaemonFailure: true, kind: "timeout" }),
  "timeout",
);
push(
  results,
  "map-failure-error",
  museDaemonClientOps.mapFailureNative({ causeIsError: true, isDaemonFailure: false, kind: null }),
  "error",
);
push(
  results,
  "map-failure-wrap",
  museDaemonClientOps.mapFailureNative({ causeIsError: false, isDaemonFailure: false, kind: null }),
  "wrap",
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
  throw new Error(`${report.failed} misc sweep fortynine case(s) differ. See ${join(outDir, "report.json")}`);
}
