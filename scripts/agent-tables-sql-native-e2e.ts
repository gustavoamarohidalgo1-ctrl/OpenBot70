import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type AgentTableSummary, agentTableStatementDecision } from "../src/backend/agent-data/agent-tables";

function agentTableSummariesDecision(
  rows: readonly (readonly unknown[])[],
  owners: ReadonlyMap<string, string>,
  counts: ReadonlyMap<string, number>,
): AgentTableSummary[] {
  const native = agentTableSummariesAllNative({
    rows,
    owners: Object.fromEntries(owners),
    counts: Object.fromEntries(counts),
  });
  if (native !== undefined) {
    const parsed: AgentTableSummary[] = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}

import {
  agentTableSummariesAllNative,
  operations as agentTablesSqlOps,
} from "../src/backend/agent-data/agent-tables-sql-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "agent-tables-sql-native-e2e");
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

function withDisabled<T>(run: () => T): T {
  process.env.OPENBOT_AGENT_TABLES_SQL_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_AGENT_TABLES_SQL_DISABLED;
  }
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: Case[] = [
  {
    name: "schema-list",
    run: () => agentTableStatementDecision("schemaList"),
    native: () =>
      agentTablesSqlOps.agentTableStatementAllNative({
        key: "schemaList",
        metadataTable: "openbot_metadata",
        name: "",
        names: [],
      }),
  },
  {
    name: "row-counts",
    run: () => agentTableStatementDecision("rowCounts", "", ['a"b', "t2"]),
    native: () =>
      agentTablesSqlOps.agentTableStatementAllNative({
        key: "rowCounts",
        metadataTable: "openbot_metadata",
        name: "",
        names: ['a"b', "t2"],
      }),
  },
  {
    name: "drop-table",
    run: () => agentTableStatementDecision("dropTable", 'x"y'),
    native: () =>
      agentTablesSqlOps.agentTableStatementAllNative({
        key: "dropTable",
        metadataTable: "openbot_metadata",
        name: 'x"y',
        names: [],
      }),
  },
  {
    name: "summaries",
    run: () =>
      agentTableSummariesDecision(
        [
          ["t1", "CREATE TABLE t1"],
          ["t2", null],
        ],
        new Map([["t1", "agent1"]]),
        new Map([["t2", 3]]),
      ),
    native: () =>
      agentTableSummariesAllNative({
        rows: [
          ["t1", "CREATE TABLE t1"],
          ["t2", null],
        ],
        owners: { t1: "agent1" },
        counts: { t2: 3 },
      }),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = withDisabled(() => entry.run());
  const native = entry.native();
  const wired = entry.run();
  const fallback = withDisabled(() => entry.run());
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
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
  throw new Error(`${report.failed} agent-tables-sql-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
