import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkAgentParameters, checkAgentSql, schemaChange } from "../src/backend/agent-data/agent-database-rules";
import {
  checkAgentParametersNative,
  checkAgentSqlNative,
  schemaChangeNative,
} from "../src/backend/agent-data/agent-database-rules-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "agent-sql-rules-native-e2e");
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

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

interface SqlCase {
  readonly name: string;
  readonly sql: string;
  readonly mode: "read" | "write";
  readonly nativeExpected: boolean;
}

const exactLengthSql = `SELECT 1 /*${"x".repeat(20000 - "SELECT 1 /*".length - 2)}*/`;

const sqlCases: SqlCase[] = [
  { name: "select-read", sql: "SELECT id FROM t", mode: "read", nativeExpected: true },
  { name: "select-write-mode", sql: "SELECT id FROM t", mode: "write", nativeExpected: true },
  { name: "insert-read", sql: "INSERT INTO t VALUES (1)", mode: "read", nativeExpected: true },
  { name: "insert-write", sql: "INSERT INTO t VALUES (1)", mode: "write", nativeExpected: true },
  { name: "update-write", sql: "UPDATE t SET x = 1", mode: "write", nativeExpected: true },
  { name: "delete-write", sql: "DELETE FROM t", mode: "write", nativeExpected: true },
  { name: "replace-write", sql: "REPLACE INTO t VALUES (1)", mode: "write", nativeExpected: true },
  { name: "create-write", sql: "CREATE TABLE t (id INTEGER)", mode: "write", nativeExpected: true },
  { name: "create-read", sql: "CREATE TABLE t (id INTEGER)", mode: "read", nativeExpected: true },
  { name: "drop-read", sql: "DROP TABLE t", mode: "read", nativeExpected: true },
  { name: "alter-write", sql: "ALTER TABLE t ADD COLUMN x TEXT", mode: "write", nativeExpected: true },
  { name: "explain-read", sql: "EXPLAIN SELECT 1", mode: "read", nativeExpected: true },
  { name: "explain-plan-read", sql: "EXPLAIN QUERY PLAN SELECT 1", mode: "read", nativeExpected: true },
  { name: "values-read", sql: "VALUES (1), (2)", mode: "read", nativeExpected: true },
  { name: "pragma-refusal", sql: "PRAGMA user_version", mode: "read", nativeExpected: true },
  { name: "attach-refusal", sql: "ATTACH DATABASE 'x.db' AS x", mode: "write", nativeExpected: true },
  { name: "detach-refusal", sql: "DETACH DATABASE x", mode: "write", nativeExpected: true },
  { name: "vacuum-refusal", sql: "VACUUM", mode: "write", nativeExpected: true },
  { name: "begin-refusal", sql: "BEGIN", mode: "write", nativeExpected: true },
  { name: "rollback-refusal", sql: "ROLLBACK", mode: "write", nativeExpected: true },
  { name: "empty", sql: "", mode: "read", nativeExpected: true },
  { name: "whitespace-only", sql: "  \n\t ", mode: "write", nativeExpected: true },
  { name: "too-long", sql: "A".repeat(20001), mode: "read", nativeExpected: true },
  { name: "exact-length", sql: exactLengthSql, mode: "read", nativeExpected: true },
  { name: "trailing-statement", sql: "SELECT 1; SELECT 2", mode: "read", nativeExpected: true },
  { name: "trailing-semicolon", sql: "SELECT 1;", mode: "read", nativeExpected: true },
  { name: "double-semicolon", sql: "SELECT 1;;", mode: "read", nativeExpected: true },
  { name: "semicolon-in-string", sql: "SELECT ';'", mode: "read", nativeExpected: true },
  { name: "semicolon-in-line-comment", sql: "SELECT 1 -- ;\n", mode: "read", nativeExpected: true },
  { name: "semicolon-in-block-comment", sql: "SELECT 1 /* ; */", mode: "read", nativeExpected: true },
  { name: "unterminated-string", sql: "SELECT 'abc", mode: "read", nativeExpected: true },
  { name: "unterminated-comment", sql: "SELECT /* abc", mode: "read", nativeExpected: true },
  { name: "unterminated-bracket", sql: "SELECT [abc", mode: "read", nativeExpected: true },
  { name: "escaped-quote", sql: "SELECT 'it''s ; fine'", mode: "read", nativeExpected: true },
  { name: "blob-literal", sql: "SELECT x'00;FF'", mode: "read", nativeExpected: true },
  { name: "double-quoted-semicolon", sql: 'SELECT "a;b"', mode: "read", nativeExpected: true },
  { name: "backtick-semicolon", sql: "SELECT `a;b`", mode: "read", nativeExpected: true },
  { name: "bracket-semicolon", sql: "SELECT [a;b]", mode: "read", nativeExpected: true },
  {
    name: "trigger-write",
    sql: "CREATE TRIGGER trg AFTER INSERT ON t BEGIN UPDATE t SET x = 1; SELECT 2; END;",
    mode: "write",
    nativeExpected: true,
  },
  {
    name: "trigger-trailing",
    sql: "CREATE TRIGGER trg AFTER INSERT ON t BEGIN UPDATE t SET x = 1; END; SELECT 1",
    mode: "write",
    nativeExpected: true,
  },
  {
    name: "create-temp-trigger",
    sql: "CREATE TEMP TRIGGER trg AFTER INSERT ON t BEGIN SELECT 1; END;",
    mode: "write",
    nativeExpected: true,
  },
  {
    name: "with-select",
    sql: "WITH cte AS (SELECT 1) SELECT * FROM cte",
    mode: "read",
    nativeExpected: true,
  },
  {
    name: "with-insert-write",
    sql: "WITH cte AS (SELECT 1) INSERT INTO t SELECT * FROM cte",
    mode: "write",
    nativeExpected: true,
  },
  {
    name: "with-insert-read",
    sql: "WITH cte AS (SELECT 1) INSERT INTO t SELECT * FROM cte",
    mode: "read",
    nativeExpected: true,
  },
  {
    name: "with-no-target",
    sql: "WITH cte AS (SELECT 1) TABLE t",
    mode: "read",
    nativeExpected: true,
  },
  { name: "unknown-read", sql: "GRANT SELECT", mode: "read", nativeExpected: true },
  { name: "unknown-write", sql: "GRANT SELECT", mode: "write", nativeExpected: true },
  { name: "depth-words-hidden", sql: "(SELECT 1)", mode: "read", nativeExpected: true },
  { name: "line-comment-first", sql: "-- hello\nSELECT 1", mode: "read", nativeExpected: true },
  { name: "block-comment-first", sql: "/* hello */ INSERT INTO t VALUES (1)", mode: "write", nativeExpected: true },
  { name: "word-prefix", sql: "selectivity", mode: "read", nativeExpected: true },
  { name: "placeholder-read", sql: "SELECT ?", mode: "read", nativeExpected: true },
  { name: "nonascii-fallback", sql: "SELECT 'café'", mode: "read", nativeExpected: false },
];

for (const entry of sqlCases) {
  process.env.OPENBOT_AGENT_SQL_RULES_DISABLED = "1";
  const expected = checkAgentSql(entry.sql, entry.mode);
  delete process.env.OPENBOT_AGENT_SQL_RULES_DISABLED;
  const actual = checkAgentSql(entry.sql, entry.mode);
  const native = checkAgentSqlNative(entry.sql, entry.mode);
  record(
    `sql:${entry.name}`,
    same(actual, expected) && (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

const schemaCases = [
  { name: "create", sql: "CREATE TABLE t (id INTEGER)", expected: "create" },
  { name: "create-temp", sql: "CREATE TEMP TABLE t (id INTEGER)", expected: "create" },
  { name: "drop", sql: "DROP TABLE t", expected: "drop" },
  { name: "alter", sql: "ALTER TABLE t ADD COLUMN x TEXT", expected: "alter" },
  { name: "select", sql: "SELECT 1", expected: null },
  { name: "explain-create", sql: "EXPLAIN CREATE TABLE t (id INTEGER)", expected: null },
  { name: "empty", sql: "", expected: null },
  { name: "comment-create", sql: "-- hi\nCREATE TABLE t (id INTEGER)", expected: "create" },
];

for (const entry of schemaCases) {
  process.env.OPENBOT_AGENT_SQL_RULES_DISABLED = "1";
  const expected = schemaChange(entry.sql);
  delete process.env.OPENBOT_AGENT_SQL_RULES_DISABLED;
  const native = schemaChangeNative(entry.sql);
  record(
    `schema:${entry.name}`,
    schemaChange(entry.sql) === expected && expected === entry.expected && same(native, expected),
    native !== undefined,
  );
}

interface ParamCase {
  readonly name: string;
  readonly sql: string;
  readonly value: unknown;
  readonly nativeExpected: boolean;
}

const paramCases: ParamCase[] = [
  { name: "null-no-placeholders", sql: "SELECT 1", value: null, nativeExpected: true },
  { name: "null-one-placeholder", sql: "SELECT ?", value: null, nativeExpected: true },
  { name: "undefined-value", sql: "SELECT ?", value: undefined, nativeExpected: false },
  { name: "correct-values", sql: "SELECT ?, ?, ?, ?", value: [1, "a", true, null], nativeExpected: true },
  { name: "too-few", sql: "SELECT ?, ?", value: [1], nativeExpected: true },
  { name: "too-many", sql: "SELECT ?", value: [1, 2], nativeExpected: true },
  { name: "named-placeholder", sql: "SELECT :name", value: [], nativeExpected: true },
  { name: "numbered-placeholder", sql: "SELECT ?1", value: [], nativeExpected: true },
  { name: "placeholder-in-string", sql: "SELECT '?', ?", value: [7], nativeExpected: true },
  { name: "placeholder-in-comment", sql: "SELECT 1 -- ?\nWHERE 1 = ?", value: [3], nativeExpected: true },
  { name: "placeholder-in-blob", sql: "SELECT x'?', ?", value: [1], nativeExpected: true },
  { name: "non-array-string", sql: "SELECT 1", value: "x", nativeExpected: true },
  { name: "non-array-object", sql: "SELECT 1", value: {}, nativeExpected: true },
  { name: "object-entry", sql: "SELECT ?", value: [{}], nativeExpected: true },
  { name: "array-entry", sql: "SELECT ?", value: [[1]], nativeExpected: true },
  { name: "nan-entry", sql: "SELECT ?", value: [Number.NaN], nativeExpected: false },
  { name: "infinity-entry", sql: "SELECT ?", value: [Number.POSITIVE_INFINITY], nativeExpected: false },
  { name: "undefined-entry", sql: "SELECT ?", value: [undefined], nativeExpected: false },
  {
    name: "too-many-parameters",
    sql: "SELECT 1",
    value: Array.from({ length: 101 }, () => 1),
    nativeExpected: true,
  },
  {
    name: "exact-parameters",
    sql: `SELECT ${Array.from({ length: 100 }, () => "?").join(",")}`,
    value: Array.from({ length: 100 }, (_, index) => index + 1),
    nativeExpected: true,
  },
  {
    name: "bytes-too-large",
    sql: "SELECT ?",
    value: ["x".repeat(1000001)],
    nativeExpected: true,
  },
  {
    name: "bytes-exact",
    sql: "SELECT ?",
    value: ["x".repeat(1000000)],
    nativeExpected: true,
  },
  { name: "bool-conversion", sql: "SELECT ?, ?", value: [true, false], nativeExpected: true },
  { name: "float-values", sql: "SELECT ?, ?", value: [1.5, -2], nativeExpected: true },
  { name: "unterminated-passthrough", sql: "SELECT 'abc", value: [1], nativeExpected: true },
  { name: "trailing-passthrough", sql: "SELECT ?; SELECT ?", value: [1, 2], nativeExpected: true },
  { name: "numbered-then-plain", sql: "SELECT ?1, ?", value: [9], nativeExpected: true },
];

for (const entry of paramCases) {
  process.env.OPENBOT_AGENT_SQL_RULES_DISABLED = "1";
  const expected = checkAgentParameters(entry.value, entry.sql);
  delete process.env.OPENBOT_AGENT_SQL_RULES_DISABLED;
  const actual = checkAgentParameters(entry.value, entry.sql);
  const native = checkAgentParametersNative(entry.value, entry.sql);
  record(
    `params:${entry.name}`,
    same(actual, expected) && (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

process.env.OPENBOT_AGENT_SQL_RULES_DISABLED = "1";
const disabledExpected = checkAgentSql("SELECT 1", "read");
const disabledFacade = checkAgentSql("SELECT 1", "read");
const disabledNative = checkAgentSqlNative("SELECT 1", "read");
delete process.env.OPENBOT_AGENT_SQL_RULES_DISABLED;
record("disabled:facade-fallback", same(disabledFacade, disabledExpected) && disabledNative === undefined, false);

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
  throw new Error(`${report.failed} agent sql rule case(s) differ. See ${join(outDir, "report.json")}`);
}
