import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkpointDueNative } from "../src/backend/database/wal-checkpoint-due-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "wal-checkpoint-due-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly stopped: boolean;
  readonly requested: boolean;
  readonly commits: number;
  readonly perCheckpoint: number;
  readonly now: number;
  readonly lastRequestAt: number | null;
}

const cases: Case[] = [
  {
    name: "below-threshold",
    stopped: false,
    requested: false,
    commits: 63,
    perCheckpoint: 64,
    now: 100000,
    lastRequestAt: 0,
  },
  {
    name: "at-threshold-gap-met",
    stopped: false,
    requested: false,
    commits: 64,
    perCheckpoint: 64,
    now: 100000,
    lastRequestAt: 99000,
  },
  {
    name: "at-threshold-gap-short",
    stopped: false,
    requested: false,
    commits: 64,
    perCheckpoint: 64,
    now: 100000,
    lastRequestAt: 99500,
  },
  {
    name: "never-requested",
    stopped: false,
    requested: false,
    commits: 64,
    perCheckpoint: 64,
    now: 100000,
    lastRequestAt: null,
  },
  {
    name: "stopped",
    stopped: true,
    requested: false,
    commits: 1000,
    perCheckpoint: 64,
    now: 100000,
    lastRequestAt: null,
  },
  {
    name: "already-requested",
    stopped: false,
    requested: true,
    commits: 1000,
    perCheckpoint: 64,
    now: 100000,
    lastRequestAt: null,
  },
  {
    name: "small-per-gap-met",
    stopped: false,
    requested: false,
    commits: 1,
    perCheckpoint: 1,
    now: 116,
    lastRequestAt: 100,
  },
  {
    name: "small-per-gap-short",
    stopped: false,
    requested: false,
    commits: 1,
    perCheckpoint: 1,
    now: 115,
    lastRequestAt: 100,
  },
];

function mirror(entry: Case): boolean {
  if (entry.stopped || entry.requested || entry.commits < entry.perCheckpoint) return false;
  const gap = (1000 * entry.perCheckpoint) / 64;
  return entry.lastRequestAt === null || entry.now - entry.lastRequestAt >= gap;
}

const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = mirror(entry);
  const native = checkpointDueNative(
    entry.stopped,
    entry.requested,
    entry.commits,
    entry.perCheckpoint,
    entry.now,
    entry.lastRequestAt ?? Number.NEGATIVE_INFINITY,
  );
  results.push({ name: entry.name, pass: native === expected, nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} wal checkpoint due case(s) differ. See ${join(outDir, "report.json")}`);
}
