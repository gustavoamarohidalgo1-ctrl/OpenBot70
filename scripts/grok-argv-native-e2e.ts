import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { grokAcpArgvNative } from "../src/backend/grok-home-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "grok-argv-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];
function check(name: string, pass: boolean, native: unknown): void {
  results.push({ name, pass, nativeUsed: native !== undefined });
}
const mediaParsed = grokAcpArgvNative.document<string[]>("json", true, true, ["read_file"]);
check(
  "media",
  Array.isArray(mediaParsed) &&
    mediaParsed.includes("--deny") &&
    mediaParsed.includes("read_file") &&
    mediaParsed.includes("mcp__*") &&
    mediaParsed[0] === "--no-auto-update",
  mediaParsed,
);
const plainParsed = grokAcpArgvNative.document<string[]>("json", false, false, []);
check(
  "plain",
  Array.isArray(plainParsed) && plainParsed.includes("--permission-mode") && plainParsed.includes("default"),
  plainParsed,
);
const generationParsed = grokAcpArgvNative.document<string[]>("json", false, true, []);
check(
  "generation",
  Array.isArray(generationParsed) && generationParsed.includes("--tools=") && generationParsed.includes("*"),
  generationParsed,
);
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
  throw new Error(`${report.failed} grok argv case(s) differ. See ${join(outDir, "report.json")}`);
}
