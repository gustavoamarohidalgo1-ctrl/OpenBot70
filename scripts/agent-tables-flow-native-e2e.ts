import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { Effect } from "effect";
import {
  AGENT_DATABASE_METADATA_TABLE,
  type AgentDatabaseHostMessage,
  type AgentDatabaseHostProcess,
} from "../src/backend/agent-data/agent-database-protocol";
import { AgentDatabaseSupervisor } from "../src/backend/agent-data/agent-database-supervisor";
import {
  AgentTables,
  agentTableCountsDecision,
  agentTableFailureDecision,
  agentTableOwnersDecision,
  agentTableStatementDecision,
} from "../src/backend/agent-data/agent-tables";
import {
  agentTableProvisionAllNative,
  agentTableSendAllNative,
  agentTableSummariesAllNative,
  agentTableWantedAllNative,
  operations,
} from "../src/backend/agent-data/agent-tables-sql-native";

const OUT = resolve(import.meta.dir, "../.openbot-build/agent-tables-flow-native-e2e");
const HOST = resolve(import.meta.dir, "../src/backend/agent-data/agent-database-host.ts");
mkdirSync(OUT, { recursive: true });

const children: ChildProcess[] = [];
const results: { name: string; pass: boolean }[] = [];

function record(name: string, condition: boolean): void {
  results.push({ name, pass: condition });
  assert.ok(condition, name);
}

function stdioHost(): AgentDatabaseHostProcess {
  const child = spawn(
    process.platform === "win32" ? "node.exe" : "node",
    ["--import", "tsx", "--disable-warning=ExperimentalWarning", HOST],
    {
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  children.push(child);
  const listeners: ((message: AgentDatabaseHostMessage) => void)[] = [];
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message: AgentDatabaseHostMessage = JSON.parse(line);
    for (const listener of listeners) listener(message);
  });
  return {
    send: (request) => child.stdin.write(`${JSON.stringify(request)}\n`),
    onMessage: (listener) => listeners.push(listener),
    onExit: (listener) => child.once("exit", (code) => listener(code)),
    kill: () => child.kill("SIGKILL"),
  };
}

let root = "";
let failure: string | null = null;
const opened: AgentTables[] = [];

try {
  for (const [key, name, names] of [
    ["schemaList", "", []],
    ["tableNames", "", []],
    ["owners", "", []],
    ["metadataCreate", "", []],
    ["forgetRemoved", "", []],
    ["claimNew", "", []],
    ["dropTable", 'x"y', []],
    ["rowCounts", "", ['a"b', "t2"]],
    ["unknown", "", []],
  ] as const) {
    process.env.OPENBOT_AGENT_TABLES_SQL_DISABLED = "1";
    const fallback = agentTableStatementDecision(key, name, [...names]);
    delete process.env.OPENBOT_AGENT_TABLES_SQL_DISABLED;
    const native = agentTableStatementDecision(key, name, [...names]);
    record(`statement:${key}`, fallback === native);
  }
  record(
    "statement:unknown-null",
    operations.agentTableStatementAllNative({
      key: "unknown",
      metadataTable: AGENT_DATABASE_METADATA_TABLE,
      name: "",
      names: [],
    }) === null,
  );
  record("statement:quote", operations.agentTableQuoteAllNative('a"b') === 'a""b');
  record("statement:quote-empty", operations.agentTableQuoteAllNative("") === "");
  record("statement:quote-plain", operations.agentTableQuoteAllNative("plain") === "plain");

  const rows = [
    ["t1", "CREATE TABLE t1"],
    ["t2", null],
  ];
  const owners = { t1: "agent1" };
  const counts = { t2: 3 };
  const nativeSummaries = agentTableSummariesAllNative({ rows, owners, counts });
  process.env.OPENBOT_AGENT_TABLES_SQL_DISABLED = "1";
  const fallbackSummaries = agentTableSummariesAllNative({ rows, owners, counts });
  const disabledQuote = operations.agentTableQuoteAllNative('a"b');
  delete process.env.OPENBOT_AGENT_TABLES_SQL_DISABLED;
  record(
    "summaries:native",
    JSON.stringify(nativeSummaries) ===
      JSON.stringify([
        { name: "t1", ownerAgentId: "agent1", rowCount: null, sql: "CREATE TABLE t1" },
        { name: "t2", ownerAgentId: null, rowCount: 3, sql: "" },
      ]),
  );
  record("summaries:fallback", JSON.stringify(fallbackSummaries) === JSON.stringify(nativeSummaries));
  record("statement:quote-disabled", disabledQuote === undefined);
  record("rows:owners", agentTableOwnersDecision([["t1", "agent1"]]).get("t1") === "agent1");
  record("rows:counts", agentTableCountsDecision([["t2", 3]]).get("t2") === 3);
  record("wanted", agentTableWantedAllNative("  Notes ") === "notes");
  record("find:index", operations.agentTableFindAllNative("t2", ["T1", "T2"]) === 1);
  record("find:missing", operations.agentTableFindAllNative("missing", ["T1", "T2"]) === null);
  record("failure:no-table", agentTableFailureDecision("noTable", "notes", 0) === "There is no table called notes.");
  record(
    "failure:owned",
    agentTableFailureDecision("ownedByOther", "notes", 0) ===
      "notes was created by another agent. Ask that agent to remove it, or the user can remove it in agent settings.",
  );
  record(
    "failure:too-many",
    agentTableFailureDecision("tooManyTables", "", 64) ===
      "There are already 64 tables. Add columns or rows to a table that exists, or remove one you created.",
  );
  const provisioned = agentTableProvisionAllNative({
    sharedRoot: "/tmp/openbot-shared",
    directory: "Data",
    fileName: "agent-data.db",
  });
  record(
    "provision",
    provisioned?.directoryPath === "/tmp/openbot-shared/Data" &&
      provisioned?.filePath === "/tmp/openbot-shared/Data/agent-data.db",
  );
  const limits = {
    maxRows: 500,
    maxResultBytes: 256000,
    maxCellChars: 2000,
    maxPageCount: 65536,
    busyTimeoutMs: 2000,
  };
  const statement = agentTableSendAllNative({
    databasePath: "/tmp/openbot-shared/Data/agent-data.db",
    mode: "write",
    provision: true,
    protectedTables: ["p"],
    sql: "SELECT 1",
    parameters: [1, "x", null],
    limits,
  });
  const parsedStatement: {
    kind?: string;
    databasePath?: string;
    mode?: string;
    provision?: boolean;
    protectedTables?: string[];
    sql?: string;
    parameters?: unknown[];
    limits?: {
      maxRows?: number;
      maxResultBytes?: number;
      maxCellChars?: number;
      maxPageCount?: number;
      busyTimeoutMs?: number;
    };
  } = JSON.parse(JSON.stringify(statement ?? {}));
  record(
    "send-statement",
    parsedStatement.kind === "statement" &&
      parsedStatement.databasePath === "/tmp/openbot-shared/Data/agent-data.db" &&
      parsedStatement.mode === "write" &&
      parsedStatement.provision === true &&
      JSON.stringify(parsedStatement.protectedTables) === JSON.stringify(["p"]) &&
      parsedStatement.sql === "SELECT 1" &&
      JSON.stringify(parsedStatement.parameters) === JSON.stringify([1, "x", null]) &&
      parsedStatement.limits?.maxRows === 500 &&
      parsedStatement.limits?.maxResultBytes === 256000 &&
      parsedStatement.limits?.maxCellChars === 2000 &&
      parsedStatement.limits?.maxPageCount === 65536 &&
      parsedStatement.limits?.busyTimeoutMs === 2000,
  );

  root = await mkdtemp(join(tmpdir(), "openbot-agent-tables-flow-e2e-"));
  const sharedRoot = join(root, "shared");
  const tables = new AgentTables({
    sharedRoot,
    supervisor: new AgentDatabaseSupervisor({ spawnHost: stdioHost }),
  });
  opened.push(tables);
  const bool = (value: boolean, name: string): void => record(name, value);
  const emptyListed = await Effect.runPromise(tables.list());
  bool(emptyListed.ok && emptyListed.value.length === 0, "flow:list-empty");
  const emptyShared = await Effect.runPromise(tables.listShared());
  bool(emptyShared.length === 0, "flow:list-shared-empty");
  const created = await Effect.runPromise(
    tables.execute("agent-a", "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)", []),
  );
  bool(created.ok && typeof created.value.changes === "number", "flow:execute-create");
  const inserted = await Effect.runPromise(tables.execute("agent-a", "INSERT INTO notes (body) VALUES (?)", ["first"]));
  bool(inserted.ok && inserted.value.changes === 1 && inserted.value.lastInsertRowid === 1, "flow:execute-insert");
  const insertedTwo = await Effect.runPromise(
    tables.execute("agent-a", "INSERT INTO notes (body) VALUES (?)", ["second"]),
  );
  bool(
    insertedTwo.ok && insertedTwo.value.changes === 1 && insertedTwo.value.lastInsertRowid === 2,
    "flow:execute-insert-two",
  );
  const queried = await Effect.runPromise(tables.query("SELECT id, body FROM notes ORDER BY id", []));
  bool(
    queried.ok &&
      JSON.stringify(queried.value.columns) === JSON.stringify(["id", "body"]) &&
      JSON.stringify(queried.value.rows) ===
        JSON.stringify([
          [1, "first"],
          [2, "second"],
        ]) &&
      queried.value.truncated === false,
    "flow:query",
  );
  const listed = await Effect.runPromise(tables.list());
  bool(
    listed.ok &&
      listed.value.length === 1 &&
      listed.value[0]?.name === "notes" &&
      listed.value[0]?.ownerAgentId === "agent-a" &&
      listed.value[0]?.rowCount === 2 &&
      listed.value[0]?.sql === "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)",
    "flow:list",
  );
  const shared = await Effect.runPromise(tables.listShared());
  bool(
    shared.length === 1 &&
      shared[0]?.name === "notes" &&
      shared[0]?.ownerAgentId === "agent-a" &&
      shared[0]?.rowCount === 2,
    "flow:list-shared",
  );
  const altered = await Effect.runPromise(tables.execute("agent-a", "ALTER TABLE notes ADD COLUMN extra TEXT", []));
  bool(altered.ok, "flow:execute-alter");
  const listedAfterAlter = await Effect.runPromise(tables.list());
  bool(
    listedAfterAlter.ok &&
      listedAfterAlter.value[0]?.ownerAgentId === "agent-a" &&
      listedAfterAlter.value[0]?.rowCount === 2,
    "flow:list-after-alter",
  );
  const oddCreated = await Effect.runPromise(tables.execute("agent-a", 'CREATE TABLE "odd""name" (id INTEGER)', []));
  bool(oddCreated.ok, "flow:create-odd-name");
  const removedOdd = await Effect.runPromise(tables.remove("agent-a", 'odd"name'));
  bool(removedOdd.ok && removedOdd.value === 'odd"name', "flow:remove-odd-name");
  const bCreated = await Effect.runPromise(tables.execute("agent-b", "CREATE TABLE b_table (id INTEGER)", []));
  bool(bCreated.ok, "flow:create-b");
  const droppedOther = await Effect.runPromise(tables.execute("agent-b", "DROP TABLE notes", []));
  bool(!droppedOther.ok && droppedOther.message.length > 0, "flow:protected-table");
  const listedAfterRefusal = await Effect.runPromise(tables.list());
  bool(
    listedAfterRefusal.ok && listedAfterRefusal.value.some((table) => table.name === "notes"),
    "flow:list-keeps-protected",
  );
  const ownedByOther = await Effect.runPromise(tables.remove("agent-b", "notes"));
  bool(
    !ownedByOther.ok &&
      ownedByOther.message ===
        "notes was created by another agent. Ask that agent to remove it, or the user can remove it in agent settings.",
    "flow:remove-owned-other",
  );
  const removedOwn = await Effect.runPromise(tables.remove("agent-b", "b_table"));
  bool(removedOwn.ok && removedOwn.value === "b_table", "flow:remove-own");
  await Effect.runPromise(tables.removeAsUser("notes"));
  const finalListed = await Effect.runPromise(tables.list());
  bool(finalListed.ok && finalListed.value.length === 0, "flow:removeAsUser");
  const missingRemove = await Effect.runPromise(tables.remove("agent-a", "missing"));
  bool(!missingRemove.ok && missingRemove.message === "There is no table called missing.", "flow:remove-missing");
  const missingExit = await Effect.runPromiseExit(tables.removeAsUser("missing"));
  bool(missingExit._tag === "Failure", "flow:removeAsUser-missing");
  await Effect.runPromise(tables.prewarm());
  record("flow:prewarm", true);

  const unicodeRoot = join(root, "unicode");
  mkdirSync(join(unicodeRoot, "Data"), { recursive: true });
  const seed = new DatabaseSync(join(unicodeRoot, "Data", "agent-data.db"));
  seed.exec(
    `CREATE TABLE ${AGENT_DATABASE_METADATA_TABLE} (table_name TEXT PRIMARY KEY, owner_agent_id TEXT NOT NULL, created_at TEXT NOT NULL)`,
  );
  seed.exec('CREATE TABLE "café" (id INTEGER PRIMARY KEY, label TEXT)');
  seed.exec("INSERT INTO \"café\" (label) VALUES ('naïve')");
  seed.exec(`INSERT INTO ${AGENT_DATABASE_METADATA_TABLE} VALUES ('café', 'agent-é', '2026-01-01T00:00:00.000Z')`);
  seed.close();
  const unicodeTables = new AgentTables({
    sharedRoot: unicodeRoot,
    supervisor: new AgentDatabaseSupervisor({ spawnHost: stdioHost }),
  });
  opened.push(unicodeTables);
  const unicodeListed = await Effect.runPromise(unicodeTables.list());
  bool(
    unicodeListed.ok &&
      unicodeListed.value.length === 1 &&
      unicodeListed.value[0]?.name === "café" &&
      unicodeListed.value[0]?.ownerAgentId === "agent-é" &&
      unicodeListed.value[0]?.rowCount === 1 &&
      unicodeListed.value[0]?.sql.includes('"café"'),
    "flow:unicode-list",
  );
  const unicodeRemoved = await Effect.runPromise(unicodeTables.remove("agent-é", "café"));
  bool(unicodeRemoved.ok && unicodeRemoved.value === "café", "flow:unicode-remove");
  const unicodeAfter = await Effect.runPromise(unicodeTables.list());
  bool(unicodeAfter.ok && unicodeAfter.value.length === 0, "flow:unicode-list-after");
} catch (error) {
  failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  for (const tables of opened.splice(0)) tables.dispose();
  await Promise.all(
    children
      .splice(0)
      .filter((child) => child.exitCode === null && child.signalCode === null)
      .map((child) => new Promise((done) => child.once("exit", done))),
  );
  if (root !== "") await rm(root, { recursive: true, force: true });
}
const report = {
  passed: failure === null,
  total: results.length,
  failed: results.filter((entry) => !entry.pass).length,
  cases: results,
  failure,
};
writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(
  `${JSON.stringify({ passed: report.passed, total: report.total, failed: report.failed, failure: report.failure }, null, 2)}\n`,
);
if (failure !== null) throw new Error("agent-tables-flow-native-e2e failed");
