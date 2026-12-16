import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { telegramNotReadySnapshotNative } from "../src/backend/messaging/messaging-prompt-text-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "telegram-not-ready-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const fields = {
  state: "signed_out",
  failure: null,
  relayUnavailableText: "R",
  serviceUnavailableText: "S",
  relayCertificateText: "C",
  relayUnreachableText: "U",
};
const results: CaseResult[] = [];
const native = telegramNotReadySnapshotNative(fields);
let parsed: unknown;
try {
  parsed = native ? JSON.parse(native) : undefined;
} catch {
  parsed = undefined;
}
results.push({
  name: "snapshot",
  pass: JSON.stringify(parsed) === JSON.stringify(fields),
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
  throw new Error(`${report.failed} telegram not ready case(s) differ. See ${join(outDir, "report.json")}`);
}
