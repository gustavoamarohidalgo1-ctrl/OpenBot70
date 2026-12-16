import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { storageFailureDecisionNative } from "../src/backend/agent/delta-buffer-native";
import { operations as providerRuntimeOps } from "../src/backend/agent/provider-runtime-native";
import { operations as appServerClientOps } from "../src/backend/app-server-client-native";
import { operations as browserHostOps } from "../src/backend/browser-host-native";
import { callNowGuardNative } from "../src/backend/claude-daemon-client-native";
import { operations as piRpcOps } from "../src/backend/pi-rpc-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-eightyeight-native-e2e");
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
  "claude-call-now-open",
  callNowGuardNative({ childPresent: true, exitCodePresent: false, stdinPresent: true }),
  { closed: false },
);
push(
  results,
  "pi-daemon-call-closed",
  piRpcOps.daemonCallGuardNative({ childPresent: false, exitCodePresent: false, stdinPresent: false }),
  { closed: true },
);
push(
  results,
  "released-usage-cli",
  providerRuntimeOps.releasedUsageDecisionNative({
    released: true,
    hasClient: false,
    usageUnreported: false,
    reportsUsage: true,
    codexType: null,
    modelProviderAccountType: "model-provider",
    accountsPresent: true,
    isKeyAccount: false,
    usageLeavesSession: false,
  }),
  { useCli: true },
);
push(results, "storage-failure-true", storageFailureDecisionNative({ storageFailure: true }), { storageFailure: true });
push(results, "mount-view-same", browserHostOps.mountViewDecisionNative({ isMainWindow: true, sameWindow: true }), {
  syncBackground: true,
  code: "sameWindow",
});
push(results, "stall-timer-clear", appServerClientOps.stallTimerGuardNative({ timerPresent: true }), {
  clearTimer: true,
});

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
  throw new Error(`${report.failed} misc sweep eightyeight case(s) differ. See ${join(outDir, "report.json")}`);
}
