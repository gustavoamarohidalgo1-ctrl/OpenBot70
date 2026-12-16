import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  carriesTurnContext,
  readInstructionsFile,
  readMemoryContext,
  readSectionTeammates,
} from "../src/backend/agent/turn-context";
import {
  carriesTurnContextNative,
  readInstructionsFileNative,
  readMemoryContextNative,
  readSectionTeammatesNative,
} from "../src/backend/agent/turn-context-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "turn-context-native-e2e");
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

interface DecodeCase {
  readonly name: string;
  readonly input: unknown;
  readonly nativeExpected: boolean;
}

function check(
  prefix: string,
  entry: DecodeCase,
  run: (input: unknown) => unknown,
  nativeRun: (input: unknown) => unknown,
): void {
  process.env.OPENBOT_TURN_CONTEXT_DISABLED = "1";
  const expected = run(entry.input);
  delete process.env.OPENBOT_TURN_CONTEXT_DISABLED;
  const native = nativeRun(entry.input);
  record(
    `${prefix}:${entry.name}`,
    same(run(entry.input), expected) && (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

const memoryCases: DecodeCase[] = [
  {
    name: "valid-context",
    input: {
      memoryContext: {
        memories: [
          { id: "m1", text: "one", origin: "automatic" },
          { id: "m2", text: "two", origin: "manual", site: "example.com" },
        ],
        storedCount: 12,
        limit: 50,
      },
    },
    nativeExpected: true,
  },
  {
    name: "filtered-entries",
    input: {
      memoryContext: {
        memories: [
          { id: "m1", text: "one", origin: "automatic" },
          { id: "m2", text: "bad origin", origin: "imported" },
          { text: "no id", origin: "manual" },
          "junk",
          { id: "m3", text: 42, origin: "manual" },
        ],
        storedCount: 3,
        limit: 10,
      },
    },
    nativeExpected: true,
  },
  { name: "missing-counts", input: { memoryContext: { memories: [] } }, nativeExpected: true },
  {
    name: "count-nonnumber",
    input: { memoryContext: { memories: [], storedCount: "3", limit: 10 } },
    nativeExpected: true,
  },
  {
    name: "memories-not-array",
    input: { memoryContext: { memories: "x", storedCount: 1, limit: 2 } },
    nativeExpected: true,
  },
  { name: "no-context", input: {}, nativeExpected: true },
  { name: "null-params", input: null, nativeExpected: true },
  {
    name: "nonascii-fallback",
    input: { memoryContext: { memories: [{ id: "m1", text: "café", origin: "automatic" }], storedCount: 1, limit: 2 } },
    nativeExpected: false,
  },
];

for (const entry of memoryCases) {
  check(
    "memory",
    entry,
    (input) => readMemoryContext(input),
    (input) => readMemoryContextNative(input),
  );
}

const sectionCases: DecodeCase[] = [
  {
    name: "valid-section",
    input: { name: "Team", members: [{ id: "a1", name: "Ada", title: "Writer" }] },
    nativeExpected: true,
  },
  {
    name: "filtered-members",
    input: {
      name: "Team",
      members: [
        { id: "a1", name: "Ada", title: "Writer" },
        { id: "a2", name: "Bo" },
        "junk",
        { id: 3, name: "Cy", title: "Dev" },
      ],
    },
    nativeExpected: true,
  },
  { name: "empty-members", input: { name: "Team", members: [] }, nativeExpected: true },
  { name: "all-filtered", input: { name: "Team", members: [{ id: "a1" }] }, nativeExpected: true },
  { name: "missing-name", input: { members: [{ id: "a1", name: "Ada", title: "Writer" }] }, nativeExpected: true },
  { name: "members-not-array", input: { name: "Team", members: "x" }, nativeExpected: true },
  { name: "null-value", input: null, nativeExpected: true },
  {
    name: "nonascii-fallback",
    input: { name: "Team", members: [{ id: "a1", name: "Renée", title: "Writer" }] },
    nativeExpected: false,
  },
];

for (const entry of sectionCases) {
  check(
    "section",
    entry,
    (input) => readSectionTeammates(input),
    (input) => readSectionTeammatesNative(input),
  );
}

const fileCases: DecodeCase[] = [
  { name: "valid-file", input: { fileName: "AGENTS.md", text: "rules", truncated: false }, nativeExpected: true },
  { name: "claude-file", input: { fileName: "CLAUDE.md", text: "rules", truncated: true }, nativeExpected: true },
  { name: "bad-name", input: { fileName: "README.md", text: "rules", truncated: false }, nativeExpected: true },
  { name: "empty-text", input: { fileName: "AGENTS.md", text: "", truncated: false }, nativeExpected: true },
  { name: "text-nonstring", input: { fileName: "AGENTS.md", text: 42, truncated: false }, nativeExpected: true },
  { name: "truncated-nonbool", input: { fileName: "AGENTS.md", text: "rules", truncated: "no" }, nativeExpected: true },
  { name: "null-value", input: null, nativeExpected: true },
  {
    name: "nonascii-fallback",
    input: { fileName: "AGENTS.md", text: "café rules", truncated: false },
    nativeExpected: false,
  },
];

for (const entry of fileCases) {
  check(
    "file",
    entry,
    (input) => readInstructionsFile(input),
    (input) => readInstructionsFileNative(input),
  );
}

const carriesCases: DecodeCase[] = [
  { name: "with-section", input: { sectionTeammates: { name: "T", members: [] } }, nativeExpected: true },
  { name: "with-null-section", input: { sectionTeammates: null }, nativeExpected: true },
  { name: "without-section", input: { other: 1 }, nativeExpected: true },
  { name: "null-params", input: null, nativeExpected: true },
  { name: "array-params", input: [1, 2], nativeExpected: true },
];

for (const entry of carriesCases) {
  check(
    "carries",
    entry,
    (input) => carriesTurnContext(input),
    (input) => carriesTurnContextNative(input),
  );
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
  throw new Error(`${report.failed} turn context case(s) differ. See ${join(outDir, "report.json")}`);
}
