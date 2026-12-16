import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-11-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: {
  name: string;
  fields: Parameters<typeof acpHelpersOps.acpFailureCauseNative>[0];
  expected: string;
}[] = [
  {
    name: "flavored",
    fields: { flavored: "network", errorString: "max_tokens", cause: "unknown", isProcessExit: true },
    expected: "network",
  },
  {
    name: "max-tokens",
    fields: { flavored: null, errorString: "max_tokens", cause: "unknown", isProcessExit: false },
    expected: "turn_limit",
  },
  {
    name: "refusal",
    fields: { flavored: null, errorString: "refusal", cause: "unknown", isProcessExit: false },
    expected: "content_blocked",
  },
  {
    name: "process-exit",
    fields: { flavored: null, errorString: null, cause: "unknown", isProcessExit: true },
    expected: "provider_exited",
  },
  {
    name: "cause-passthrough",
    fields: { flavored: null, errorString: "other", cause: "timeout", isProcessExit: false },
    expected: "timeout",
  },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = acpHelpersOps.acpFailureCauseNative(entry.fields);
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} acp helpers 11 case(s) differ. See ${join(outDir, "report.json")}`);
}
