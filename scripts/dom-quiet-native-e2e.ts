import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { domQuietScriptNative } from "../src/backend/dom-quiet-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "dom-quiet-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const fields = {
  watchKey: '"openbot.domQuietWatch"',
  modeJson: '"watch"',
  maxScanned: 5000,
  lifetimeMs: 30000,
  quietMs: 150,
  floorMs: 250,
  deadlineMs: 2000,
};
const results: CaseResult[] = [];
const native = domQuietScriptNative(fields);
const nativeText = native ?? "";
results.push({
  name: "dom-quiet-script",
  pass:
    native?.startsWith("(() => {") === true &&
    nativeText.includes('Symbol.for("openbot.domQuietWatch")') &&
    nativeText.includes("\"watch\" === 'watch'") &&
    nativeText.includes("scanned < 5000") &&
    nativeText.includes("setTimeout(watch.stop, 30000)"),
  nativeUsed: native !== undefined,
});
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
  throw new Error(`${report.failed} dom quiet case(s) differ. See ${join(outDir, "report.json")}`);
}
