import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NativeRecord } from "../src/backend/native-protocol";
import type { ProviderHistoryRoutineState } from "../src/backend/provider-history-import";
import { operations as nativePage } from "../src/backend/provider-history-page-native";

function providerHistoryPageDecision(input: NativeRecord<"ProviderHistoryPageDecisionInput">): {
  complete: boolean;
  repeated: boolean;
  itemOffset: number;
  throughItemIndex: number | null;
} {
  const native = nativePage.providerHistoryPageAllNative({ ...input });
  if (native !== undefined) {
    const parsed: { complete: boolean; repeated: boolean; itemOffset: number; throughItemIndex: number | null } =
      JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}

function providerHistoryFragmentDecision(input: NativeRecord<"ProviderHistoryFragmentDecisionInput">): {
  action: string;
  providerCovered: boolean;
  turnWaits: boolean;
} {
  const native = nativePage.providerHistoryFragmentAllNative({ ...input });
  if (native !== undefined) {
    const parsed: { action: string; providerCovered: boolean; turnWaits: boolean } = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}
function providerHistoryRoutineDecision(
  input: NativeRecord<"ProviderHistoryRoutineDecisionInput">,
): ProviderHistoryRoutineState {
  const native = nativePage.providerHistoryRoutineAllNative(JSON.parse(JSON.stringify(input)));
  if (native !== undefined) {
    const parsed: ProviderHistoryRoutineState = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}
function providerHistoryLiveTurnDecision(input: NativeRecord<"ProviderHistoryLiveTurnDecisionInput">): string {
  const native = nativePage.providerHistoryLiveTurnAllNative({ ...input });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function providerHistoryMarkStateDecision(
  input: NativeRecord<"ProviderHistoryMarkStateDecisionInput">,
): "active" | "complete" | null {
  const native = nativePage.providerHistoryMarkAllNative({ ...input });
  if (native === "active" || native === "complete" || native === null) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-history-page-native-e2e");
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

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const routineBase = {
  routineState: "unset" as const,
  requestsOnly: true,
  replied: false,
  markers: 0,
  reported: false,
  filler: false,
  failureReported: false,
  imageGenerated: false,
  noUpdateCalled: false,
  needsNoUpdate: false,
  items: [],
};

const cases: Case[] = [
  {
    name: "page-complete",
    run: () => providerHistoryPageDecision({ pageIndexes: [1, 2], afterIndex: 0, pageLimit: 5 }),
    native: () => {
      const value = nativePage.providerHistoryPageAllNative({
        pageIndexes: [1, 2],
        afterIndex: 0,
        pageLimit: 5,
      });
      return value === undefined
        ? undefined
        : {
            complete: value.complete,
            repeated: value.repeated,
            itemOffset: value.itemOffset,
            throughItemIndex: typeof value.throughItemIndex === "number" ? value.throughItemIndex : null,
          };
    },
  },
  {
    name: "page-repeated",
    run: () => providerHistoryPageDecision({ pageIndexes: [0], afterIndex: 0, pageLimit: 5 }),
    native: () => {
      const value = nativePage.providerHistoryPageAllNative({
        pageIndexes: [0],
        afterIndex: 0,
        pageLimit: 5,
      });
      return value === undefined
        ? undefined
        : {
            complete: value.complete,
            repeated: value.repeated,
            itemOffset: value.itemOffset,
            throughItemIndex: typeof value.throughItemIndex === "number" ? value.throughItemIndex : null,
          };
    },
  },
  {
    name: "mark-active",
    run: () =>
      providerHistoryMarkStateDecision({
        providerCovered: true,
        retired: false,
        currentState: "active",
        turnWaits: true,
      }),
    native: () =>
      nativePage.providerHistoryMarkAllNative({
        providerCovered: true,
        retired: false,
        currentState: "active",
        turnWaits: true,
      }),
  },
  {
    name: "mark-null",
    run: () =>
      providerHistoryMarkStateDecision({
        providerCovered: false,
        retired: false,
        currentState: "active",
        turnWaits: false,
      }),
    native: () =>
      nativePage.providerHistoryMarkAllNative({
        providerCovered: false,
        retired: false,
        currentState: "active",
        turnWaits: false,
      }),
  },
  {
    name: "fragment-import",
    run: () =>
      providerHistoryFragmentDecision({
        complete: true,
        turnImported: false,
        compactedItems: false,
        rewrittenHas: false,
        recordsOnly: false,
      }),
    native: () =>
      nativePage.providerHistoryFragmentAllNative({
        complete: true,
        turnImported: false,
        compactedItems: false,
        rewrittenHas: false,
        recordsOnly: false,
      }),
  },
  {
    name: "fragment-wait",
    run: () =>
      providerHistoryFragmentDecision({
        complete: true,
        turnImported: false,
        compactedItems: true,
        rewrittenHas: false,
        recordsOnly: false,
      }),
    native: () =>
      nativePage.providerHistoryFragmentAllNative({
        complete: true,
        turnImported: false,
        compactedItems: true,
        rewrittenHas: false,
        recordsOnly: false,
      }),
  },
  {
    name: "live-turn-fragment",
    run: () =>
      providerHistoryLiveTurnDecision({
        fragmentLiveTurnId: null,
        providerClaude: false,
        storedPromptTurnId: null,
        fragmentTurnId: "turn-1",
      }),
    native: () =>
      nativePage.providerHistoryLiveTurnAllNative({
        fragmentLiveTurnId: null,
        providerClaude: false,
        storedPromptTurnId: null,
        fragmentTurnId: "turn-1",
      }),
  },
  {
    name: "routine-empty",
    run: () => providerHistoryRoutineDecision(routineBase),
    native: () => nativePage.providerHistoryRoutineAllNative(JSON.parse(JSON.stringify(routineBase))),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const native = entry.native();
  const wired = entry.run();
  const pass = matches(wired, native);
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
    `${report.failed} provider-history-page-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
