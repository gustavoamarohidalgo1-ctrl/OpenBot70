import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "state-thread-config-native-e2e");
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
const native = parseNative(
  claudeHelpersOps.readStateThreadConfigNative({
    params: {
      cwd: "/work",
      model: "claude-x",
      runtimeWorkspaceRoots: ["/work", "/shared", 42],
      persistSession: false,
      profileGeneration: true,
      outputSchema: { type: "object" },
      excludedFolders: ["/work/secret"],
      writeAreas: ["/tmp"],
    },
    cwd: "/work",
    computerUse: true,
    agentId: "agent-1",
  }),
);
results.push({
  name: "state-thread-config",
  pass:
    isDynamicRecord(native) &&
    native.cwd === "/work" &&
    native.model === "claude-x" &&
    !("effort" in native) &&
    Array.isArray(native.additionalDirectories) &&
    native.additionalDirectories.join(",") === "/work,/shared" &&
    native.persistSession === false &&
    native.profileGeneration === true &&
    isDynamicRecord(native.outputSchema) &&
    native.computerUse === true &&
    native.agentId === "agent-1",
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
  throw new Error(`${report.failed} state thread config case(s) differ. See ${join(outDir, "report.json")}`);
}
