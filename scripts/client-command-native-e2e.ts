import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ClientBrowserCommand } from "@openbot/contracts/team-protocol/client-browser-v1";
import { clientCommandAllNative } from "../src/backend/agent/client-command-native";

function clientCommandDecision(_tool: string, _args: unknown, _tabId: string): ClientBrowserCommand | string {
  throw new Error("Native operation is unavailable.");
}

function unwrap(
  result: { kind?: unknown; command?: unknown; text?: unknown } | undefined,
): ClientBrowserCommand | string | undefined {
  if (result === undefined) return undefined;
  if (result.kind === "command") {
    const parsed: ClientBrowserCommand = JSON.parse(JSON.stringify(result.command));
    return parsed;
  }
  if (result.kind === "error" && typeof result.text === "string") return result.text;
  return undefined;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "client-command-native-e2e");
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
  process.env.OPENBOT_CLIENT_COMMAND_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_CLIENT_COMMAND_DISABLED;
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
    name: "command-open",
    run: () => clientCommandDecision("open", { url: "https://example.com" }, "tab-1"),
    native: () =>
      unwrap(
        clientCommandAllNative({
          tool: "open",
          personText:
            "On a Chrome tab, the person types passwords and other secrets. Ask the person to type it in that tab, then go on.",
          unsupportedText: "UNSUPPORTED",
          parseError: null,
          callTool: "open",
          tabId: "tab-1",
          args: { url: "https://example.com" },
          targetIsString: false,
          targetValue: null,
          targetError: null,
        }),
      ),
  },
  {
    name: "command-screenshot-ref",
    run: () => clientCommandDecision("screenshot", { tabId: "tab-1", ref: "r1" }, "tab-1"),
    native: () =>
      unwrap(
        clientCommandAllNative({
          tool: "screenshot",
          personText:
            "On a Chrome tab, the person types passwords and other secrets. Ask the person to type it in that tab, then go on.",
          unsupportedText: "UNSUPPORTED",
          parseError: null,
          callTool: "screenshot",
          tabId: "tab-1",
          args: { tabId: "tab-1", ref: "r1" },
          targetIsString: false,
          targetValue: null,
          targetError: null,
        }),
      ),
  },
  {
    name: "command-secret-person",
    run: () => clientCommandDecision("submit_secret", {}, "tab-1"),
    native: () =>
      unwrap(
        clientCommandAllNative({
          tool: "submit_secret",
          personText:
            "On a Chrome tab, the person types passwords and other secrets. Ask the person to type it in that tab, then go on.",
          unsupportedText: "UNSUPPORTED",
          parseError: null,
          callTool: null,
          tabId: "tab-1",
          args: {},
          targetIsString: false,
          targetValue: null,
          targetError: null,
        }),
      ),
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
  throw new Error(`${report.failed} client-command-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
