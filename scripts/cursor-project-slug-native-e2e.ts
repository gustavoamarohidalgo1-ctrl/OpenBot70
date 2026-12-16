import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nativeAdapter } from "../src/backend/native-request";

const { cursorProjectSlugNative } = nativeAdapter("cursor-project-slug").api;

function cursorProjectSlug(path: string): string {
  const native = cursorProjectSlugNative(path);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "cursor-project-slug-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly path: string;
}

const cases: Case[] = [
  { name: "plain", path: "/home/user/project" },
  { name: "mixed-separators", path: "/home/user/my.project_v2" },
  { name: "windows-path", path: "C:\\Users\\test\\proj" },
  { name: "runs", path: "/a--b//c..d" },
  { name: "trailing-dash", path: "/trailing-" },
  { name: "leading-dash", path: "/-leading" },
  { name: "empty", path: "" },
  { name: "root-only", path: "/" },
  { name: "unicode", path: "café-projet" },
  { name: "spaces-dots", path: "/a/b_c d.e" },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_CURSOR_PROJECT_SLUG_DISABLED = "1";
  const expected = cursorProjectSlug(entry.path);
  delete process.env.OPENBOT_CURSOR_PROJECT_SLUG_DISABLED;
  const native = cursorProjectSlugNative(entry.path);
  const wired = cursorProjectSlug(entry.path);
  process.env.OPENBOT_CURSOR_PROJECT_SLUG_DISABLED = "1";
  const fallback = cursorProjectSlug(entry.path);
  delete process.env.OPENBOT_CURSOR_PROJECT_SLUG_DISABLED;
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
  throw new Error(`${report.failed} cursor project slug case(s) differ. See ${join(outDir, "report.json")}`);
}
