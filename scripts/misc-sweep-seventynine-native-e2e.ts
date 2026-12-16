import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as providerRuntimeOps } from "../src/backend/agent/provider-runtime-native";
import { operations as threadEventCompactionOps } from "../src/backend/database/thread-event-compaction-native";
import { ensureChildGuardNative } from "../src/backend/instructions-daemon-client-native";
import {
  transportInitialStateNative,
  transportStateNative,
  transportUpsertDecisionNative,
} from "../src/backend/messaging/whatsapp/whatsapp-transport-native";
import { operations as museDaemonClientOps } from "../src/backend/muse-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-seventynine-native-e2e");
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
  "batch-limit-stop",
  threadEventCompactionOps.batchLimitNative({
    events: 10,
    bytes: 0,
    elapsedMs: 0,
    batchEvents: 10,
    batchBytes: 1000,
    batchMilliseconds: 1000,
  }),
  { stop: true },
);
push(
  results,
  "own-process-confined-account",
  providerRuntimeOps.ownProcessDecisionNative({ confined: true, accountPresent: true }),
  {
    code: "confinedAccount",
  },
);
push(results, "ensure-child-reuse", ensureChildGuardNative({ childAlive: true }), { reuse: true });
push(results, "spawn-daemon-guard", museDaemonClientOps.spawnDaemonGuardNative({ childPresent: true }), {
  spawn: false,
});
push(results, "transport-state-forward", transportStateNative({ mappedPresent: true, sinkPresent: true }), {
  forward: true,
});
push(results, "transport-initial-connected", transportInitialStateNative({ sessionOpen: true }), {
  initial: "connected",
});
push(results, "transport-upsert-append", transportUpsertDecisionNative({ fresh: false, isAppend: true }), {
  code: "append",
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
  throw new Error(`${report.failed} misc sweep seventynine case(s) differ. See ${join(outDir, "report.json")}`);
}
