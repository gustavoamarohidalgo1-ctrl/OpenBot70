import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps, textBeforeThinkingNative } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-helpers-8-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const endCases: { name: string; text: string; limit: number; expected: string }[] = [
  { name: "short", text: "hello", limit: 10, expected: "hello" },
  { name: "exact", text: "0123456789", limit: 10, expected: "0123456789" },
  { name: "cut", text: "0123456789ABCDEF", limit: 10, expected: "01234\n…\nBCDEF" },
];

const beforeCases: { name: string; blocks: { type: string; text: string | null }[]; expected: string }[] = [
  {
    name: "with-follows",
    blocks: [
      { type: "text", text: "a" },
      { type: "thinking", text: null },
      { type: "text", text: "b" },
    ],
    expected: "a\n",
  },
  {
    name: "no-follows",
    blocks: [
      { type: "text", text: "a" },
      { type: "thinking", text: null },
    ],
    expected: "a",
  },
  { name: "no-thinking", blocks: [{ type: "text", text: "a" }], expected: "" },
  {
    name: "empty-before",
    blocks: [
      { type: "thinking", text: null },
      { type: "text", text: "b" },
    ],
    expected: "",
  },
];
const results: CaseResult[] = [];
for (const entry of endCases) {
  const native = claudeHelpersOps.textEndsNative(entry.text, entry.limit);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
for (const entry of beforeCases) {
  const native = textBeforeThinkingNative(entry.blocks);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} claude helpers 8 case(s) differ. See ${join(outDir, "report.json")}`);
}
