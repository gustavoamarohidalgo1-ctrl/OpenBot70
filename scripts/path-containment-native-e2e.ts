import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isPathInside } from "../src/backend/path-containment";
import { isPathInsideNative } from "../src/backend/path-containment-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "path-containment-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly root: string;
  readonly target: string;
  readonly nativeExpected: boolean;
}

const cases: Case[] = [
  { name: "equal", root: "/a/b", target: "/a/b", nativeExpected: true },
  { name: "child", root: "/a/b", target: "/a/b/c/d", nativeExpected: true },
  { name: "sibling-prefix", root: "/a/b", target: "/a/b2", nativeExpected: true },
  { name: "parent", root: "/a/b/c", target: "/a/b", nativeExpected: true },
  { name: "root-slash", root: "/", target: "/x/y", nativeExpected: true },
  { name: "target-slash", root: "/a", target: "/", nativeExpected: true },
  { name: "trailing-slash-root", root: "/a/b/", target: "/a/b", nativeExpected: true },
  { name: "trailing-slash-target", root: "/a/b", target: "/a/b/", nativeExpected: true },
  { name: "dot-in-root", root: "/a/./b", target: "/a/b/c", nativeExpected: true },
  { name: "dot-in-target", root: "/a/b", target: "/a/./b/c", nativeExpected: true },
  { name: "dotdot-inside", root: "/a/b", target: "/a/x/../b/c", nativeExpected: true },
  { name: "dotdot-escape", root: "/a/b", target: "/a/b/../../etc", nativeExpected: true },
  { name: "dotdot-above-root", root: "/a", target: "/../../etc/passwd", nativeExpected: true },
  { name: "duplicate-slashes", root: "//a//b", target: "/a/b/c", nativeExpected: true },
  { name: "unicode-segments", root: "/home/café/日本", target: "/home/café/日本/ファイル.txt", nativeExpected: true },
  { name: "backslash-segment", root: "/a/b", target: "/a/b/c\\d", nativeExpected: true },
  { name: "deep-child", root: "/a", target: "/a/b/c/d/e/f", nativeExpected: true },
  { name: "dotdot-in-root", root: "/a/x/../b", target: "/a/b/c", nativeExpected: true },
  { name: "empty-target", root: "/a/b", target: "", nativeExpected: false },
  { name: "relative-root", root: "a/b", target: "/a/b/c", nativeExpected: false },
  { name: "relative-target", root: "/a/b", target: "a/b/c", nativeExpected: false },
  { name: "win32-strings-posix-host", root: "C:\\a", target: "C:\\a\\b", nativeExpected: false },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_PATH_CONTAINMENT_DISABLED = "1";
  const expected = isPathInside(entry.root, entry.target);
  delete process.env.OPENBOT_PATH_CONTAINMENT_DISABLED;
  const native = isPathInsideNative(entry.root, entry.target);
  const wired = isPathInside(entry.root, entry.target);
  process.env.OPENBOT_PATH_CONTAINMENT_DISABLED = "1";
  const fallback = isPathInside(entry.root, entry.target);
  delete process.env.OPENBOT_PATH_CONTAINMENT_DISABLED;
  const pass =
    wired === expected && fallback === expected && (entry.nativeExpected ? native === expected : native === undefined);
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
  throw new Error(`${report.failed} path containment case(s) differ. See ${join(outDir, "report.json")}`);
}
