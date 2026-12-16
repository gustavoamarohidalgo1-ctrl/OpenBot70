import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isClosedConnectionNative } from "../src/backend/acp-connection-native";
import { operations as piRefusalOps } from "../src/backend/pi-refusal-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-fortysix-native-e2e");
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
  "state-handle-notification",
  piRefusalOps.stateHandleLineNative({
    parseOk: true,
    isRecord: true,
    eventType: "notification",
    paramsIsRecord: true,
    messageIsString: false,
    callbackShapeOk: false,
    threadIdShapeOk: false,
    idIsNumber: false,
    hasPending: false,
    errorIsRecord: false,
  }),
  "notification",
);
push(
  results,
  "state-handle-thread-exit",
  piRefusalOps.stateHandleLineNative({
    parseOk: true,
    isRecord: true,
    eventType: "threadExit",
    paramsIsRecord: true,
    messageIsString: false,
    callbackShapeOk: false,
    threadIdShapeOk: true,
    idIsNumber: false,
    hasPending: false,
    errorIsRecord: false,
  }),
  "threadExit",
);
push(
  results,
  "state-handle-resolve",
  piRefusalOps.stateHandleLineNative({
    parseOk: true,
    isRecord: true,
    eventType: null,
    paramsIsRecord: false,
    messageIsString: false,
    callbackShapeOk: false,
    threadIdShapeOk: false,
    idIsNumber: true,
    hasPending: true,
    errorIsRecord: false,
  }),
  "resolve",
);
push(
  results,
  "state-handle-parse-error",
  piRefusalOps.stateHandleLineNative({
    parseOk: false,
    isRecord: false,
    eventType: null,
    paramsIsRecord: false,
    messageIsString: false,
    callbackShapeOk: false,
    threadIdShapeOk: false,
    idIsNumber: false,
    hasPending: false,
    errorIsRecord: false,
  }),
  "parseError",
);
push(results, "closed-connection", isClosedConnectionNative("ACP connection closed"), true);
push(results, "closed-connection-other", isClosedConnectionNative("boom"), false);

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
  throw new Error(`${report.failed} misc sweep fortysix case(s) differ. See ${join(outDir, "report.json")}`);
}
