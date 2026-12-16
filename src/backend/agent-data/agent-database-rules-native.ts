// biome-ignore-all format assist/source/organizeImports: compact token layout
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { attemptNative, nativeDocument, nativeStringFilter } from "../native-request";
import { isJsonValue } from "../native-guards";
import { AGENT_DATABASE_LIMITS, type AgentDatabaseMode, type AgentDatabaseParameter } from "./agent-database-protocol";
import type { AgentDatabaseCheck, AgentSchemaChange } from "./agent-database-rules";

const runAgentSqlRules = nativeStringFilter("openbot_native_agent_sql_rules_v1");
const disabled = (): boolean => process.env.OPENBOT_AGENT_SQL_RULES_DISABLED === "1";

function callNative<T>(request: unknown): T | undefined {
  return attemptNative(() => {
    if (disabled()) return undefined;
    const raw = runAgentSqlRules(JSON.stringify(request));
    return raw === undefined ? undefined : nativeDocument<T>("object", raw);
  });
}

export function checkAgentSqlNative(sql: string, mode: AgentDatabaseMode): AgentDatabaseCheck<string> | undefined {
  if (typeof sql !== "string") return undefined;
  return callNative<AgentDatabaseCheck<string>>({
    op: "checkSql",
    sql,
    mode,
    maxSqlLength: AGENT_DATABASE_LIMITS.maxSqlLength,
  });
}

export function schemaChangeNative(sql: string): AgentSchemaChange | null | undefined {
  if (typeof sql !== "string") return undefined;
  return callNative<{ change: AgentSchemaChange | null }>({ op: "schemaChange", sql })?.change;
}

export function checkAgentParametersNative(
  value: unknown,
  sql: string,
): AgentDatabaseCheck<AgentDatabaseParameter[]> | undefined {
  if (typeof sql !== "string" || !isJsonValue(value, 0)) return undefined;
  return callNative<AgentDatabaseCheck<AgentDatabaseParameter[]>>({
    op: "checkParameters",
    value,
    sql,
    maxParameters: AGENT_DATABASE_LIMITS.maxParameters,
    maxParameterBytes: AGENT_DATABASE_LIMITS.maxParameterBytes,
  });
}

export function databaseFailureNative(fields: {
  readonly code: number | null;
  readonly message: string;
  readonly mode: string;
  readonly redactedMessage: string;
  readonly fullCode: number;
  readonly busyCode: number;
  readonly readonlyCode: number;
}): string | undefined {
  return callNative<{ value: string }>({ op: "databaseFailure", ...fields })?.value;
}

export function authorizeNative(fields: {
  readonly action: number;
  readonly first: string | null;
  readonly second: string | null;
  readonly triggerOrView: string | null;
  readonly provisioning: boolean;
  readonly protectedTables: readonly string[];
  readonly metadataTable: string;
  readonly modulePragmas: readonly string[];
  readonly allowedVtables: readonly string[];
  readonly deniedFunctions: readonly string[];
  readonly constants: unknown;
}): number | undefined {
  return callNative<{ value: number }>({
    op: "authorize",
    ...fields,
    protectedTables: [...fields.protectedTables],
    modulePragmas: [...fields.modulePragmas],
    allowedVtables: [...fields.allowedVtables],
    deniedFunctions: [...fields.deniedFunctions],
  })?.value;
}

function rulesTextValue(request: unknown): string | undefined {
  return callNative<{ value: string }>(request)?.value;
}

export const cellValueNative = (fields: {
  readonly kind: string;
  readonly byteLength: number;
  readonly bigintText: string;
  readonly numberValue: number | null;
  readonly text: string;
  readonly maxCellChars: number;
}): string | undefined => rulesTextValue({ op: "cellValue", ...fields });

export const evictOldestNative = (fields: {
  readonly entries: readonly (readonly [string, number])[];
  readonly maxOpen: number;
}): string | undefined =>
  rulesTextValue({
    op: "evictOldest",
    entries: fields.entries.map(([key, at]) => [key, at]),
    maxOpen: fields.maxOpen,
  });

export function schemaVersionDecisionNative(
  version: number,
  mode: string,
  schemaVersion: number,
): string | undefined {
  return rulesTextValue({ op: "schemaVersionDecision", version, mode, schemaVersion });
}

export function reopenChmodListNative(
  entries: readonly {
    readonly path: string;
    readonly accessOk: boolean;
    readonly mode: number | null;
    readonly ownerBits: number;
  }[],
): string | undefined {
  return rulesTextValue({ op: "reopenChmodList", entries: [...entries] });
}

export function closePathKeysNative(databasePath: string): string[] | undefined {
  return callNative<{ value: string[] }>({ op: "closePathKeys", databasePath })?.value;
}

export function matchPlaceholdersNative(fields: {
  readonly expectedNull: boolean;
  readonly expected: number | null;
  readonly paramCount: number;
}): DynamicRecord | undefined {
  return callNative<{ value: DynamicRecord }>({ op: "matchPlaceholders", ...fields })?.value;
}
