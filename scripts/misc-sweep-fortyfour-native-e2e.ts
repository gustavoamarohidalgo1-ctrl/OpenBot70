import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as piRefusalOps } from "../src/backend/pi-refusal-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-fortyfour-native-e2e");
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
  "daemon-line-record",
  piRefusalOps.handleDaemonLineNative({
    parseOk: true,
    isRecord: true,
    eventType: "record",
    paramsIsRecord: true,
    recordIsRecord: true,
    messageIsString: false,
    invalidTrue: false,
    spawnTrue: false,
    idIsNumber: false,
    hasPending: false,
    errorIsRecord: false,
  }),
  "record",
);
push(
  results,
  "daemon-line-exit-plain",
  piRefusalOps.handleDaemonLineNative({
    parseOk: true,
    isRecord: true,
    eventType: "exit",
    paramsIsRecord: true,
    recordIsRecord: false,
    messageIsString: true,
    invalidTrue: true,
    spawnTrue: false,
    idIsNumber: false,
    hasPending: false,
    errorIsRecord: false,
  }),
  "exitPlain",
);
push(
  results,
  "daemon-line-resolve",
  piRefusalOps.handleDaemonLineNative({
    parseOk: true,
    isRecord: true,
    eventType: null,
    paramsIsRecord: false,
    recordIsRecord: false,
    messageIsString: false,
    invalidTrue: false,
    spawnTrue: false,
    idIsNumber: true,
    hasPending: true,
    errorIsRecord: false,
  }),
  "resolve",
);
push(
  results,
  "daemon-line-parse-error",
  piRefusalOps.handleDaemonLineNative({
    parseOk: false,
    isRecord: false,
    eventType: null,
    paramsIsRecord: false,
    recordIsRecord: false,
    messageIsString: false,
    invalidTrue: false,
    spawnTrue: false,
    idIsNumber: false,
    hasPending: false,
    errorIsRecord: false,
  }),
  "parseError",
);
push(results, "daemon-died-ignore", piRefusalOps.daemonDiedNative(true), "ignore");
push(results, "daemon-died-fail", piRefusalOps.daemonDiedNative(false), "fail");
push(results, "complete-turn-log", piRefusalOps.completeTurnNative({ appendPresent: true, appendFailed: true }), "log");
push(
  results,
  "complete-turn-silent",
  piRefusalOps.completeTurnNative({ appendPresent: true, appendFailed: false }),
  "silent",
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
  throw new Error(`${report.failed} misc sweep fortyfour case(s) differ. See ${join(outDir, "report.json")}`);
}
