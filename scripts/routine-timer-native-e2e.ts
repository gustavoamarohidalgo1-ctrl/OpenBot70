import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { RoutineTimer } from "../src/backend/routine-timer";
import { nextDueAtNative, routineArmDelayNative } from "../src/backend/routine-timer-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "routine-timer-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

interface DueCase {
  readonly name: string;
  readonly dues: Array<string | null>;
  readonly nativeExpected: boolean;
}

const dueCases: DueCase[] = [
  { name: "empty", dues: [], nativeExpected: true },
  { name: "all-null", dues: [null, null], nativeExpected: true },
  { name: "single", dues: ["2026-12-01T10:00:00Z"], nativeExpected: true },
  {
    name: "earliest-among-several",
    dues: ["2026-12-03T10:00:00Z", "2026-12-01T10:00:00Z", "2026-12-02T10:00:00Z"],
    nativeExpected: true,
  },
  {
    name: "duplicates-and-nulls",
    dues: [null, "2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z"],
    nativeExpected: true,
  },
  { name: "nonascii-fallback", dues: ["café-date"], nativeExpected: false },
];

function expectedDue(dues: Array<string | null>): string | null {
  let earliest: string | null = null;
  for (const due of dues) {
    if (due && (!earliest || due < earliest)) earliest = due;
  }
  return earliest;
}

for (const entry of dueCases) {
  const timer = new RoutineTimer(
    () => entry.dues.map((dueAt) => ({ nextDueAt: () => dueAt, processDue: () => Effect.never })),
    () => true,
    () => undefined,
  );
  process.env.OPENBOT_ROUTINE_TIMER_DISABLED = "1";
  const expected = timer.nextDueAt();
  delete process.env.OPENBOT_ROUTINE_TIMER_DISABLED;
  const native = nextDueAtNative(entry.dues);
  record(
    `due:${entry.name}`,
    timer.nextDueAt() === expected &&
      expected === expectedDue(entry.dues) &&
      (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}
interface DelayCase {
  readonly name: string;
  readonly dueInMs: number;
  readonly refireGapMs: number;
  readonly expected: number;
  readonly nativeExpected: boolean;
}

const NOW = 1_700_000_000_000;
const MAX_DELAY = 60_000;

const delayCases: DelayCase[] = [
  { name: "past-due-zero", dueInMs: -5000, refireGapMs: -1000, expected: 0, nativeExpected: true },
  { name: "cap-at-max", dueInMs: 120_000, refireGapMs: -5000, expected: MAX_DELAY, nativeExpected: true },
  { name: "refire-gap-wins", dueInMs: 30_000, refireGapMs: 45_000, expected: 45_000, nativeExpected: true },
  { name: "due-wins-negative-gap", dueInMs: 30_000, refireGapMs: -8000, expected: 30_000, nativeExpected: true },
  { name: "exact-cap", dueInMs: 60_000, refireGapMs: 0, expected: 60_000, nativeExpected: true },
  { name: "immediate", dueInMs: 0, refireGapMs: -2000, expected: 0, nativeExpected: true },
  {
    name: "infinite-gap-fallback",
    dueInMs: 5000,
    refireGapMs: Number.NEGATIVE_INFINITY,
    expected: 5000,
    nativeExpected: false,
  },
];

for (const entry of delayCases) {
  const dueAtMs = NOW + entry.dueInMs;
  const formula = Math.max(0, Math.min(dueAtMs - NOW, MAX_DELAY), entry.refireGapMs);
  const native = routineArmDelayNative(dueAtMs, NOW, entry.refireGapMs, MAX_DELAY);
  record(
    `delay:${entry.name}`,
    formula === entry.expected && (entry.nativeExpected ? native === entry.expected : native === undefined),
    native !== undefined,
  );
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
  throw new Error(`${report.failed} routine timer case(s) differ. See ${join(outDir, "report.json")}`);
}
