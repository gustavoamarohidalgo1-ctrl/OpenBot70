import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { interruptPlanNative } from "../src/backend/agent/image-gen-runtime-native";
import { recentErrorsNative } from "../src/backend/agent/openbot-tool-router-native";
import { pumpDecisionNative } from "../src/backend/agent-data/agent-database-supervisor-native";
import { whatsappQueueDecisionNative } from "../src/backend/messaging/whatsapp/whatsapp-transport-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-seventyfour-native-e2e");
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
  "recent-errors-text",
  recentErrorsNative({
    errors: [
      { at: 2, formattedText: "b" },
      { at: 1, formattedText: "a" },
      { at: 3, formattedText: "b" },
    ],
    keepLast: 5,
    charLimit: 100,
  }),
  { text: "a\nb" },
);
push(results, "whatsapp-queue-merge", whatsappQueueDecisionNative({ pendingPresent: true, textOnly: true }), {
  code: "merge",
});
push(
  results,
  "pump-timed-out",
  pumpDecisionNative({
    guardBlocked: false,
    waitingToRetry: false,
    hostReady: true,
    nextPresent: true,
    timedOut: true,
  }),
  { code: "timedOut" },
);
push(
  results,
  "interrupt-plan",
  interruptPlanNative({
    turnId: "t1",
    operations: [{ keyMatches: true }, { keyMatches: false }],
    messages: [
      { turnId: "t1", hasMedia: true, status: "running" },
      { turnId: "t1", hasMedia: true, status: "completed" },
    ],
  }),
  { interruptOps: [true, false], interruptMessages: [true, false] },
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
  throw new Error(`${report.failed} misc sweep seventyfour case(s) differ. See ${join(outDir, "report.json")}`);
}
