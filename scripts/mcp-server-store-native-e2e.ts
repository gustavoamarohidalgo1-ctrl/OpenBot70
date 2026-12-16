import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { isCatalogNpxRow, readServer } from "../src/backend/mcp-server-store";
import { mcpServerReadNative } from "../src/backend/mcp-server-store-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mcp-server-store-native-e2e");

function libraryFile():
  | "openbot_mcp_server_store.dll"
  | "libopenbot_mcp_server_store.dylib"
  | "libopenbot_mcp_server_store.so" {
  if (process.platform === "win32") return "openbot_mcp_server_store.dll";
  if (process.platform === "darwin") return "libopenbot_mcp_server_store.dylib";
  return "libopenbot_mcp_server_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

interface ReadOutcome {
  readonly result: ReturnType<typeof readServer>;
  readonly reports: ReadonlyArray<{ readonly message: string; readonly reason: string }>;
}

type Decoded = ReadOutcome | boolean;
type Outcome = { readonly value: Decoded } | { readonly error: string };

function outcome(run: () => Decoded): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function serverRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    mcp_server_id: "server-1",
    name: "Local",
    transport: "stdio",
    enabled: 1,
    command: "npx",
    args_json: '["-y","pkg"]',
    env_json: '[{"key":"A","value":"1"}]',
    env_passthrough_json: '["HOME"]',
    working_directory: "",
    url: "",
    headers_json: "[]",
    ...overrides,
  };
}

function readWithReports(row: DynamicRecord): ReadOutcome {
  const reports: Array<{ message: string; reason: string }> = [];
  const result = readServer(row, (_row, message, reason) => {
    reports.push({ message, reason });
  });
  return { result, reports };
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

const CASES: readonly DecodeCase[] = [
  { name: "server-normal", run: () => outcome(() => readWithReports(serverRow())) },
  {
    name: "server-invalid-transport",
    run: () => outcome(() => readWithReports(serverRow({ transport: "bogus" }))),
  },
  {
    name: "server-args-decode-fail",
    run: () => outcome(() => readWithReports(serverRow({ args_json: "not json" }))),
  },
  {
    name: "server-command-too-long",
    run: () => outcome(() => readWithReports(serverRow({ command: "x".repeat(INPUT_LIMITS.mcpCommand + 1) }))),
  },
  {
    name: "server-name-too-long",
    run: () => outcome(() => readWithReports(serverRow({ name: "x".repeat(INPUT_LIMITS.mcpServerName + 1) }))),
  },
  {
    name: "server-missing-name",
    run: () => {
      const { name: _name, ...row } = serverRow();
      return outcome(() => readWithReports(row));
    },
  },
  {
    name: "catalog-row-match",
    run: () =>
      outcome(() =>
        isCatalogNpxRow(
          { name: "apple-apps", transport: "stdio", command: "npx", args_json: '["-y","mcp-icloud@2.1.3"]' },
          "apple-apps",
          ["-y", "mcp-icloud@2.1.3"],
        ),
      ),
  },
  {
    name: "catalog-row-wrong-args",
    run: () =>
      outcome(() =>
        isCatalogNpxRow(
          { name: "apple-apps", transport: "stdio", command: "npx", args_json: '["-y","other"]' },
          "apple-apps",
          ["-y", "mcp-icloud@2.1.3"],
        ),
      ),
  },
  {
    name: "catalog-row-nonstring-args",
    run: () =>
      outcome(() =>
        isCatalogNpxRow({ name: "apple-apps", transport: "stdio", command: "npx", args_json: 5 }, "apple-apps", ["-y"]),
      ),
  },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_MCP_SERVER_STORE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_MCP_SERVER_STORE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_MCP_SERVER_STORE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_MCP_SERVER_STORE_DISABLED;
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_MCP_SERVER_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `mcp server store library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  let directPass = mcpServerReadNative(serverRow())?.config.id === "server-1";
  process.env.OPENBOT_MCP_SERVER_STORE_DISABLED = "1";
  directPass = directPass && mcpServerReadNative(serverRow()) === undefined;
  delete process.env.OPENBOT_MCP_SERVER_STORE_DISABLED;
  results.push({ name: "direct-native-and-disabled", pass: directPass });

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
