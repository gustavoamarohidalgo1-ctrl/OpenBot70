import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-smalls-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: JSON.stringify(native) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
  });
}
check(
  "origin-owned",
  claudeHelpersOps.startedTaskOriginNative({ owned: true, parentKind: "none", parentValue: null, turnId: "t1" }),
  "owned",
);
check(
  "origin-parent",
  claudeHelpersOps.startedTaskOriginNative({ owned: false, parentKind: "turn", parentValue: "p1", turnId: "t1" }),
  "p1",
);
check(
  "origin-turn",
  claudeHelpersOps.startedTaskOriginNative({ owned: false, parentKind: "none", parentValue: null, turnId: "t1" }),
  "t1",
);
check("auth-status-ok", parseNative(claudeHelpersOps.parseAuthStatusNative({ loggedIn: true, email: "a@b.c" })), {
  loggedIn: true,
  email: "a@b.c",
});
check("auth-status-bad", claudeHelpersOps.parseAuthStatusNative({ loggedIn: "yes" }), "");
check(
  "input-text",
  claudeHelpersOps.readInputTextNative({
    input: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }],
  }),
  "a\nb",
);
check("input-text-empty", claudeHelpersOps.readInputTextNative({ nope: 1 }), "");
check("setting-sources-profile", parseNative(claudeHelpersOps.claudeSettingSourcesNative(true, true, false)), []);
check("setting-sources-user", parseNative(claudeHelpersOps.claudeSettingSourcesNative(false, true, true)), ["user"]);
check("setting-sources-all", parseNative(claudeHelpersOps.claudeSettingSourcesNative(false, false, false)), [
  "project",
  "local",
]);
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
  throw new Error(`${report.failed} claude smalls case(s) differ. See ${join(outDir, "report.json")}`);
}
