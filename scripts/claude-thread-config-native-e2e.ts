import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as claudeHelpersOps } from "../src/backend/claude-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-thread-config-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const fields = {
  roots: ["/work", "/extra", "/work"],
  cwd: "/work",
  model: "claude-x",
  effort: null,
  developerInstructions: "be brief",
  persistSession: false,
  shortPromptCache: true,
  profileGeneration: false,
  outputSchema: null,
  computerUse: true,
  channelTools: false,
  workspaceOnly: true,
  excludedFolders: ["node_modules"],
  writeAreas: ["/work/out"],
  excludedInstructionFiles: [],
  agentId: "agent-1",
};
const results: CaseResult[] = [];
const nativeText = claudeHelpersOps.readThreadConfigNative(fields);
let native: unknown;
try {
  native = nativeText ? JSON.parse(nativeText) : undefined;
} catch {
  native = undefined;
}
results.push({
  name: "thread-config",
  pass:
    JSON.stringify(native) ===
    JSON.stringify({
      cwd: "/work",
      model: "claude-x",
      developerInstructions: "be brief",
      additionalDirectories: ["/work", "/extra"],
      persistSession: false,
      shortPromptCache: true,
      profileGeneration: false,
      outputSchema: null,
      computerUse: true,
      channelTools: false,
      workspaceOnly: true,
      excludedFolders: ["node_modules"],
      writeAreas: ["/work/out"],
      excludedInstructionFiles: [],
      agentId: "agent-1",
    }),
  nativeUsed: nativeText !== undefined,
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
  throw new Error(`${report.failed} claude thread config case(s) differ. See ${join(outDir, "report.json")}`);
}
