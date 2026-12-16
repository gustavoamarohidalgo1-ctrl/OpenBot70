import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { authorizeNative } from "../src/backend/agent-data/agent-database-rules-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "authorize-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];
const constants = {
  attach: 18,
  detach: 19,
  pragma: 20,
  createVtable: 21,
  function: 22,
  insert: 23,
  update: 24,
  delete: 25,
  dropTable: 26,
  dropVtable: 27,
  alterTable: 28,
  createTrigger: 29,
  dropTrigger: 30,
  dropTempTrigger: 31,
  createTempTrigger: 32,
  deny: 1,
  ok: 0,
};
function authorize(action: number, first: string | null, second: string | null) {
  return authorizeNative({
    action,
    first,
    second,
    triggerOrView: null,
    provisioning: false,
    protectedTables: ["secrets"],
    metadataTable: "openbot_metadata",
    modulePragmas: ["page_size"],
    allowedVtables: ["fts5"],
    deniedFunctions: ["readfile"],
    constants,
  });
}
function check(name: string, pass: boolean, native: unknown): void {
  results.push({ name, pass, nativeUsed: native !== undefined });
}
check("attach-denied", authorize(18, null, null) === 1, authorize(18, null, null));
check("pragma-ok", authorize(20, "PAGE_SIZE", null) === 0, authorize(20, "PAGE_SIZE", null));
check("pragma-denied", authorize(20, "journal_mode", null) === 1, authorize(20, "journal_mode", null));
check("drop-protected", authorize(26, "Secrets", null) === 1, authorize(26, "Secrets", null));
check("drop-free", authorize(26, "notes", null) === 0, authorize(26, "notes", null));
check("insert-metadata", authorize(23, "openbot_metadata", null) === 1, authorize(23, "openbot_metadata", null));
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
  throw new Error(`${report.failed} authorize case(s) differ. See ${join(outDir, "report.json")}`);
}
