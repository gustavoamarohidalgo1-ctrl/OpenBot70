import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";
import { operations as crmStoreOps } from "../src/backend/crm/crm-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-thirtyseven-native-e2e");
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
  "source-owns-plan",
  crmStoreOps.sourceOwnsNative({
    kind: "plan-update",
    planSourcePresent: true,
    paymentSourcePresent: false,
    anyPaymentSourcePresent: false,
    linkedChange: false,
  }),
  true,
);
push(
  results,
  "source-owns-other",
  crmStoreOps.sourceOwnsNative({
    kind: "customer-create",
    planSourcePresent: true,
    paymentSourcePresent: true,
    anyPaymentSourcePresent: true,
    linkedChange: true,
  }),
  false,
);
push(
  results,
  "emit-thinking-start",
  claudeHelpersOps.emitThinkingNative({ hasTurn: true, deltaEmpty: false, thinkingStarted: false }),
  "start",
);
push(
  results,
  "emit-thinking-ignore",
  claudeHelpersOps.emitThinkingNative({ hasTurn: true, deltaEmpty: true, thinkingStarted: false }),
  "ignore",
);
push(
  results,
  "correct-narration-apply",
  claudeHelpersOps.correctNarrationNative({
    hasTurn: true,
    hasLast: true,
    publishedText: "Hello wor",
    lastText: "wor",
    turnText: "",
    completeText: "Hello world",
  }),
  { action: "apply", publishedText: "Hello world", corrected: "world", turnText: "" },
);
push(
  results,
  "note-ended-continue",
  claudeHelpersOps.noteEndedTaskNative({ hasTurn: true, unprompted: true, originDiffers: true }),
  "continue",
);
push(
  results,
  "note-ended-ended",
  claudeHelpersOps.noteEndedTaskNative({ hasTurn: false, unprompted: false, originDiffers: false }),
  "ended",
);
push(
  results,
  "flush-narration",
  claudeHelpersOps.flushNarrationNative({
    hasText: true,
    turnId: "t1",
    narrationCount: 2,
    idSuffix: ":aside",
    text: "note text",
  }),
  { action: "flush", id: "t1:narration:2:aside", text: "note text" },
);
push(
  results,
  "flush-narration-empty",
  claudeHelpersOps.flushNarrationNative({ hasText: false, turnId: "t1", narrationCount: 0, idSuffix: "", text: "" }),
  { action: "ignore" },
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
  throw new Error(`${report.failed} misc sweep thirtyseven case(s) differ. See ${join(outDir, "report.json")}`);
}
