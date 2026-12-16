import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { devinSignInPageRelayed } from "../src/backend/acp-sign-in";
import { operations as acpSignInOps } from "../src/backend/acp-sign-in-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "devin-sign-in-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly platform: string;
  readonly expected: boolean;
}

const cases: Case[] = [
  { name: "linux", platform: "linux", expected: true },
  { name: "darwin", platform: "darwin", expected: false },
  { name: "win32", platform: "win32", expected: false },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = acpSignInOps.devinSignInPageRelayedNative(entry.platform);
  let pass = native === entry.expected;
  if (entry.platform === process.platform) {
    process.env.OPENBOT_ACP_SIGN_IN_DISABLED = "1";
    const expected = devinSignInPageRelayed();
    delete process.env.OPENBOT_ACP_SIGN_IN_DISABLED;
    const wired = devinSignInPageRelayed();
    pass = pass && wired === expected && expected === entry.expected;
  }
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
  throw new Error(`${report.failed} devin sign in case(s) differ. See ${join(outDir, "report.json")}`);
}
