import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { retiredSessionNeedsHistoryRead } from "../src/backend/provider-history-import";
import { retiredSessionNeedsHistoryReadNative } from "../src/backend/retired-session-history-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "retired-session-history-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly imported: { state: string; updatedAt: string } | null;
  readonly retiredAt: string;
}

const cases: Case[] = [
  { name: "missing", imported: null, retiredAt: "2026-12-10T00:00:00.000Z" },
  {
    name: "incomplete",
    imported: { state: "pending", updatedAt: "2026-12-11T00:00:00.000Z" },
    retiredAt: "2026-12-10T00:00:00.000Z",
  },
  {
    name: "complete-older",
    imported: { state: "complete", updatedAt: "2026-12-09T00:00:00.000Z" },
    retiredAt: "2026-12-10T00:00:00.000Z",
  },
  {
    name: "complete-newer",
    imported: { state: "complete", updatedAt: "2026-12-11T00:00:00.000Z" },
    retiredAt: "2026-12-10T00:00:00.000Z",
  },
  {
    name: "complete-equal",
    imported: { state: "complete", updatedAt: "2026-12-10T00:00:00.000Z" },
    retiredAt: "2026-12-10T00:00:00.000Z",
  },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_RETIRED_SESSION_HISTORY_DISABLED = "1";
  const expected = retiredSessionNeedsHistoryRead(entry.imported, entry.retiredAt);
  delete process.env.OPENBOT_RETIRED_SESSION_HISTORY_DISABLED;
  const native = retiredSessionNeedsHistoryReadNative(
    entry.imported?.state ?? null,
    entry.imported?.updatedAt ?? null,
    entry.retiredAt,
  );
  const wired = retiredSessionNeedsHistoryRead(entry.imported, entry.retiredAt);
  process.env.OPENBOT_RETIRED_SESSION_HISTORY_DISABLED = "1";
  const fallback = retiredSessionNeedsHistoryRead(entry.imported, entry.retiredAt);
  delete process.env.OPENBOT_RETIRED_SESSION_HISTORY_DISABLED;
  const pass = wired === expected && fallback === expected && native === expected;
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
  throw new Error(`${report.failed} retired session history case(s) differ. See ${join(outDir, "report.json")}`);
}
