import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { taskkillCommand, taskkillFailure } from "../src/backend/windows-process-tree";
import { taskkillCommandNative, taskkillFailureCodeNative } from "../src/backend/windows-process-tree-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "windows-process-tree-native-e2e");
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
  process.env.OPENBOT_WINDOWS_PROCESS_TREE_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_WINDOWS_PROCESS_TREE_DISABLED;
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

function withSystemRoot<T>(root: string | undefined, run: () => T): T {
  const previous = process.env.SystemRoot;
  if (root === undefined) delete process.env.SystemRoot;
  else process.env.SystemRoot = root;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = previous;
  }
}

const cases: Case[] = [
  {
    name: "failure-numeric",
    run: () => taskkillFailure({ code: 128 }),
    native: () => {
      const code = taskkillFailureCodeNative(128);
      return code === undefined ? undefined : { code };
    },
  },
  {
    name: "failure-string",
    run: () => taskkillFailure({ code: "EPERM" }),
    native: () => {
      const code = taskkillFailureCodeNative("EPERM");
      return code === undefined ? undefined : { code };
    },
  },
  {
    name: "failure-bool",
    run: () => taskkillFailure({ code: true }),
    native: () => {
      const code = taskkillFailureCodeNative(true);
      return code === undefined ? undefined : { code };
    },
  },
  {
    name: "failure-null-cause",
    run: () => taskkillFailure(null),
    native: () => {
      const code = taskkillFailureCodeNative(null);
      return code === undefined ? undefined : { code };
    },
  },
  {
    name: "command-default-root",
    run: () => withSystemRoot(undefined, () => taskkillCommand(42)),
    native: () => taskkillCommandNative(42, null),
  },
  {
    name: "command-custom-root",
    run: () => withSystemRoot("D:\\Win NT", () => taskkillCommand(7)),
    native: () => taskkillCommandNative(7, "D:\\Win NT"),
  },
  {
    name: "command-trailing-slash",
    run: () => withSystemRoot("C:\\Windows\\", () => taskkillCommand(9)),
    native: () => taskkillCommandNative(9, "C:\\Windows\\"),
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
  throw new Error(`${report.failed} windows-process-tree case(s) differ. See ${join(outDir, "report.json")}`);
}
