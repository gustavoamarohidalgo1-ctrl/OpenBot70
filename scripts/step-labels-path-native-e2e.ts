import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileName, shownPath } from "../src/backend/agent/step-labels";
import {
  fileNameCandidateNative,
  quoteExceedsNative,
  shownPathCandidateNative,
  stripOuterQuotesNative,
} from "../src/backend/agent/step-labels-path-native";

function quoteExceedsLimit(length: number, limit: number): boolean {
  return quoteExceedsNative(length, limit) ?? length > limit;
}

function stripOuterQuotes(path: string): string {
  return stripOuterQuotesNative(path) ?? path.replace(/^['"]|['"]$/gu, "");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "step-labels-path-native-e2e");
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
    name: "file-posix",
    run: () => fileName("/work/project/index.ts"),
    native: () => {
      const candidate = fileNameCandidateNative("/work/project/index.ts", process.platform === "win32");
      return candidate === undefined ? undefined : candidate;
    },
  },
  {
    name: "file-quoted",
    run: () => fileName("'/work/project/index.ts'"),
    native: () => fileNameCandidateNative("'/work/project/index.ts'", process.platform === "win32"),
  },
  {
    name: "file-trailing-slash",
    run: () => fileName("/work/project/"),
    native: () => fileNameCandidateNative("/work/project/", process.platform === "win32"),
  },
  {
    name: "shown-home",
    run: () => shownPath(homedir()),
    native: () => shownPathCandidateNative(homedir(), homedir()),
  },
  {
    name: "shown-inside-home",
    run: () => shownPath(`${homedir()}/work/file.ts`),
    native: () => shownPathCandidateNative(`${homedir()}/work/file.ts`, homedir()),
  },
  {
    name: "shown-outside",
    run: () => shownPath("/etc/hosts"),
    native: () => shownPathCandidateNative("/etc/hosts", homedir()),
  },
  {
    name: "quote-over",
    run: () => quoteExceedsLimit(49, 48),
    native: () => quoteExceedsNative(49, 48),
  },
  {
    name: "quote-equal",
    run: () => quoteExceedsLimit(48, 48),
    native: () => quoteExceedsNative(48, 48),
  },
  {
    name: "strip-quotes",
    run: () => stripOuterQuotes("'/work/x'"),
    native: () => stripOuterQuotesNative("'/work/x'"),
  },
  {
    name: "strip-no-quotes",
    run: () => stripOuterQuotes("/work/x"),
    native: () => stripOuterQuotesNative("/work/x"),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const native = entry.native();
  const wired = entry.run();
  const expected = native;
  const pass = matches(wired, expected) && matches(native, expected);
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
  throw new Error(`${report.failed} step-labels-path-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
