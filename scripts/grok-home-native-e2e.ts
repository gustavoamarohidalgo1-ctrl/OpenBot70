import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { grokHomeDirectoryNative } from "../src/backend/grok-home-native";
import { grokHomeDirectory } from "../src/backend/process-confinement";

const outDir = join(import.meta.dir, "..", ".openbot-build", "grok-home-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly grokHome: string | undefined;
  readonly home: string;
}

const cases: Case[] = [
  { name: "no-env", grokHome: undefined, home: "/home/user" },
  { name: "env-trimmed", grokHome: "  /custom/grok  ", home: "/home/user" },
  { name: "env-empty", grokHome: "", home: "/home/user" },
  { name: "env-blank", grokHome: "   ", home: "/home/user" },
  { name: "home-trailing-slash", grokHome: undefined, home: "/home/user/" },
  { name: "home-root", grokHome: undefined, home: "/" },
  { name: "home-empty", grokHome: undefined, home: "" },
  { name: "home-relative", grokHome: undefined, home: "relative/home" },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const env = entry.grokHome === undefined ? {} : { GROK_HOME: entry.grokHome };
  process.env.OPENBOT_GROK_HOME_DISABLED = "1";
  const expected = grokHomeDirectory(env, entry.home);
  delete process.env.OPENBOT_GROK_HOME_DISABLED;
  const native = grokHomeDirectoryNative(entry.grokHome ?? null, entry.home);
  const wired = grokHomeDirectory(env, entry.home);
  process.env.OPENBOT_GROK_HOME_DISABLED = "1";
  const fallback = grokHomeDirectory(env, entry.home);
  delete process.env.OPENBOT_GROK_HOME_DISABLED;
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
  throw new Error(`${report.failed} grok home case(s) differ. See ${join(outDir, "report.json")}`);
}
