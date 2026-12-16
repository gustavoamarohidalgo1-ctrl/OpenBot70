import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isTerminalTtyNative, terminalLoginCommandNative } from "../src/backend/provider-terminal-login-native";

function terminalLoginCommand(executable: string): string {
  return terminalLoginCommandNative(executable) ?? `'${executable.replaceAll("'", "'\\''")}'`;
}
function isTerminalTty(tty: string): boolean {
  return isTerminalTtyNative(tty) ?? /^\/dev\/ttys\d+$/u.test(tty);
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-terminal-login-native-e2e");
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
  process.env.OPENBOT_PROVIDER_TERMINAL_LOGIN_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_PROVIDER_TERMINAL_LOGIN_DISABLED;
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
    name: "command-plain",
    run: () => terminalLoginCommand("/usr/bin/codex"),
    native: () => terminalLoginCommandNative("/usr/bin/codex"),
  },
  {
    name: "command-quote",
    run: () => terminalLoginCommand("/opt/a'b/run"),
    native: () => terminalLoginCommandNative("/opt/a'b/run"),
  },
  {
    name: "command-spaces",
    run: () => terminalLoginCommand("/opt/my cli/run --flag"),
    native: () => terminalLoginCommandNative("/opt/my cli/run --flag"),
  },
  {
    name: "tty-valid",
    run: () => isTerminalTty("/dev/ttys012"),
    native: () => isTerminalTtyNative("/dev/ttys012"),
  },
  {
    name: "tty-empty-suffix",
    run: () => isTerminalTty("/dev/ttys"),
    native: () => isTerminalTtyNative("/dev/ttys"),
  },
  {
    name: "tty-other-device",
    run: () => isTerminalTty("/dev/tty1"),
    native: () => isTerminalTtyNative("/dev/tty1"),
  },
  {
    name: "tty-trailing-text",
    run: () => isTerminalTty("/dev/ttys12x"),
    native: () => isTerminalTtyNative("/dev/ttys12x"),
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
  throw new Error(
    `${report.failed} provider-terminal-login-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
