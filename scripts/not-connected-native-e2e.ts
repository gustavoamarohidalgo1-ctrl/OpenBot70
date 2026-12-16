import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { notConnectedDecision } from "../src/backend/mcp-oauth-proxy";
import { nativeLibrary } from "../src/backend/native-request";

const callNative = nativeLibrary("not-connected");

import type { ErrorChainNode } from "../src/backend/not-connected-native";

const notConnectedNative = (tree: ErrorChainNode | null) => callNative.select("boolean", { op: "notConnected", tree });

const outDir = join(import.meta.dir, "..", ".openbot-build", "not-connected-native-e2e");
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
  process.env.OPENBOT_NOT_CONNECTED_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_NOT_CONNECTED_DISABLED;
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
    name: "code-timeout",
    run: () => notConnectedDecision({ code: "UND_ERR_CONNECT_TIMEOUT" }),
    native: () => notConnectedNative({ code: "UND_ERR_CONNECT_TIMEOUT" }),
  },
  {
    name: "syscall-connect",
    run: () => notConnectedDecision({ syscall: "connect" }),
    native: () => notConnectedNative({ syscall: "connect" }),
  },
  {
    name: "cause-chain",
    run: () => notConnectedDecision({ cause: { code: "EAI_AGAIN" } }),
    native: () => notConnectedNative({ cause: { code: "EAI_AGAIN" } }),
  },
  {
    name: "aggregate-all",
    run: () =>
      notConnectedDecision({
        aggregate: true,
        errors: [{ code: "EAI_AGAIN" }, { syscall: "connect" }],
      }),
    native: () =>
      notConnectedNative({
        aggregate: true,
        errors: [{ code: "EAI_AGAIN" }, { syscall: "connect" }],
      }),
  },
  {
    name: "aggregate-mixed",
    run: () =>
      notConnectedDecision({
        aggregate: true,
        errors: [{ code: "EAI_AGAIN" }, { code: "OTHER" }],
      }),
    native: () =>
      notConnectedNative({
        aggregate: true,
        errors: [{ code: "EAI_AGAIN" }, { code: "OTHER" }],
      }),
  },
  {
    name: "plain-error",
    run: () => notConnectedDecision({ cause: { code: "OTHER" } }),
    native: () => notConnectedNative({ cause: { code: "OTHER" } }),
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
  throw new Error(`${report.failed} not-connected-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
