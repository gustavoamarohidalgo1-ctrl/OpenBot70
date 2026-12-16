import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as providerRuntimeOps } from "../src/backend/agent/provider-runtime-native";
import { startedTaskReportsNative, operations as turnLifecycleOps } from "../src/backend/agent/turn-lifecycle-native";
import { operations as cliShapesOps } from "../src/backend/cli-shapes-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-nine-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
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
  "spawn-block",
  cliShapesOps.isWindowsSpawnBlockNative({ isWindows: true, isRecord: true, code: "UNKNOWN", syscall: "spawn foo" }),
  true,
);
push(
  results,
  "spawn-block-posix",
  cliShapesOps.isWindowsSpawnBlockNative({ isWindows: false, isRecord: true, code: "UNKNOWN", syscall: "spawn foo" }),
  false,
);
push(
  results,
  "start-failure-record",
  cliShapesOps.startFailureNative({
    isCodexCliError: false,
    isRecord: true,
    codeKind: "string",
    codeValue: "ENOENT",
    signal: null,
  }),
  { code: "ENOENT" },
);
push(
  results,
  "start-failure-signal",
  cliShapesOps.startFailureNative({
    isCodexCliError: false,
    isRecord: true,
    codeKind: "other",
    codeValue: { x: 1 },
    signal: "SIGTERM",
  }),
  { code: null, signal: "SIGTERM" },
);

push(
  results,
  "safety-block-claude",
  turnLifecycleOps.safetyBlockTextNative({
    providerId: "claude",
    dropped: true,
    texts: { claudeDropped: "CD", claudeKept: "CK", codexDropped: "XD", codexKept: "XK" },
  }),
  "CD",
);
push(
  results,
  "safety-block-codex-kept",
  turnLifecycleOps.safetyBlockTextNative({
    providerId: "codex",
    dropped: false,
    texts: { claudeDropped: "CD", claudeKept: "CK", codexDropped: "XD", codexKept: "XK" },
  }),
  "XK",
);
push(
  results,
  "answered-request",
  turnLifecycleOps.answeredRequestTurnNative({ count: 2, allTeammateRequests: true, writesNoAnswer: true }),
  true,
);
push(
  results,
  "answered-request-empty",
  turnLifecycleOps.answeredRequestTurnNative({ count: 0, allTeammateRequests: true, writesNoAnswer: true }),
  false,
);
push(
  results,
  "started-task-reports",
  parsed(
    startedTaskReportsNative([
      { origin: "a", text: "one" },
      { origin: "b", text: "two" },
      { origin: "a", text: "three" },
      { origin: null, text: "skip" },
    ]),
  ),
  [
    ["a", ["one", "three"]],
    ["b", ["two"]],
  ],
);

push(
  results,
  "account-changed",
  providerRuntimeOps.accountChangedNative(
    { type: "oauth", email: "a@example.com", organization: "org1", planType: "pro" },
    { type: "oauth", email: "a@example.com", organization: "org2", planType: "pro" },
  ),
  true,
);
push(
  results,
  "account-same",
  providerRuntimeOps.accountChangedNative(
    { type: "oauth", email: "a@example.com", organization: "org1", planType: "pro" },
    { type: "oauth", email: "a@example.com", organization: "org1", planType: "pro" },
  ),
  false,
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
  throw new Error(`${report.failed} misc sweep nine case(s) differ. See ${join(outDir, "report.json")}`);
}
