import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { githubObjectKey } from "../src/backend/workflows/github-matching";
import { githubObjectKeyNative } from "../src/backend/workflows/github-object-key-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "github-object-key-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

type Change =
  | { kind: "comment" | "review"; id: number }
  | { kind: "issue"; number: number }
  | { kind: "label"; name: string }
  | { kind: "assignee" | "reviewer"; login: string }
  | { kind: "close" | "reopen" };

interface Case {
  readonly name: string;
  readonly change: Change;
}

const cases: Case[] = [
  { name: "comment", change: { kind: "comment", id: 42 } },
  { name: "review", change: { kind: "review", id: 7 } },
  { name: "issue", change: { kind: "issue", number: 123 } },
  { name: "label", change: { kind: "label", name: "BugFix" } },
  { name: "assignee", change: { kind: "assignee", login: "OctoCat" } },
  { name: "reviewer", change: { kind: "reviewer", login: "Hubot" } },
  { name: "close", change: { kind: "close" } },
  { name: "reopen", change: { kind: "reopen" } },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_GITHUB_OBJECT_KEY_DISABLED = "1";
  const expected = githubObjectKey(entry.change);
  delete process.env.OPENBOT_GITHUB_OBJECT_KEY_DISABLED;
  const native = githubObjectKeyNative(entry.change);
  const wired = githubObjectKey(entry.change);
  process.env.OPENBOT_GITHUB_OBJECT_KEY_DISABLED = "1";
  const fallback = githubObjectKey(entry.change);
  delete process.env.OPENBOT_GITHUB_OBJECT_KEY_DISABLED;
  const pass = wired === expected && fallback === expected && native === expected;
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
  throw new Error(`${report.failed} github object key case(s) differ. See ${join(outDir, "report.json")}`);
}
