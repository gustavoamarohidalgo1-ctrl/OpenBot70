import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { organizePlanNative } from "../src/backend/library-folders-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "organize-plan-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
function baseFields(extra: DynamicRecord) {
  return {
    action: "rename",
    args: { folder: "Reports", name: "Annual" },
    ownFolders: [
      { id: "f1", name: "Reports", parentId: null },
      { id: "f2", name: "Annual", parentId: null },
    ],
    namesResult: null,
    filesPlan: null,
    toIsNull: true,
    placement: {},
    levelsLimit: 5,
    nameLimit: 60,
    ...extra,
  };
}
const results: CaseResult[] = [];
function check(name: string, pass: boolean, native: unknown): void {
  results.push({ name, pass, nativeUsed: native !== undefined });
}
const duplicate = parseNative(organizePlanNative(baseFields({})));
check(
  "rename-duplicate",
  isDynamicRecord(duplicate) && duplicate.kind === "error" && typeof duplicate.error === "string",
  duplicate,
);
const create = parseNative(
  organizePlanNative({
    ...baseFields({ action: "create", args: { folder: "New/Sub" } }),
    namesResult: { names: ["New", "Sub"] },
    filesPlan: null,
  }),
);
check("create-path", isDynamicRecord(create) && create.kind === "placePath" && Array.isArray(create.names), create);
const del = parseNative(
  organizePlanNative({
    ...baseFields({ action: "delete", args: { folder: "Reports" } }),
    placement: { file1: "f1" },
  }),
);
check(
  "delete-plan",
  isDynamicRecord(del) && del.kind === "delete" && del.foldersDeleted === 1 && del.filesInNoFolder === 1,
  del,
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
  throw new Error(`${report.failed} organize plan case(s) differ. See ${join(outDir, "report.json")}`);
}
