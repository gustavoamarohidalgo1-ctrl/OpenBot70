import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-3-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const emojiAtBoundary = `${"a".repeat(999)}🚀${"b".repeat(50)}`;
const results: CaseResult[] = [];
function mirror(text: string): string {
  if (text.length <= 1000) return text;
  const code = text.charCodeAt(999);
  const end = code >= 0xd800 && code <= 0xdbff ? 999 : 1000;
  return `${text.slice(0, end)}…`;
}
for (const [name, text] of [
  ["short", "hello"],
  ["exact", "a".repeat(1000)],
  ["over", "a".repeat(1001)],
  ["emoji-boundary", emojiAtBoundary],
] as const) {
  const native = acpHelpersOps.cutApprovalInputNative(text);
  results.push({ name, pass: native === mirror(text), nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} acp helpers 3 case(s) differ. See ${join(outDir, "report.json")}`);
}
