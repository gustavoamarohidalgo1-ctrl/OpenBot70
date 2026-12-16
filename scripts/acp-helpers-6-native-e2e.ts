import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  operations as acpHelpersOps,
  callsNoUpdateToolNative,
  claimApprovedEditNative,
} from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-6-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const permissionCases: { name: string; paths: string[]; cwd: string | null; expected: string[] }[] = [
  { name: "relative", paths: ["a/b.txt", "a/../c.txt"], cwd: "/work", expected: ["/work/a/b.txt", "/work/c.txt"] },
  { name: "absolute", paths: ["/x/y.txt"], cwd: "/work", expected: ["/x/y.txt"] },
  { name: "no-cwd", paths: ["a.txt", "a.txt"], cwd: null, expected: ["a.txt"] },
];

const toolPathCases: { name: string; locations: string[]; inputValues: string[]; expected: string[] }[] = [
  {
    name: "normalize",
    locations: ["Src\\Main.TS"],
    inputValues: ["src\\other.ts", "SRC/main.ts"],
    expected: ["src/main.ts", "src/other.ts"],
  },
];
const results: CaseResult[] = [];
for (const entry of permissionCases) {
  const native = acpHelpersOps.permissionFilePathsNative(entry.paths, entry.cwd);
  results.push({
    name: entry.name,
    pass: JSON.stringify(native) === JSON.stringify(entry.expected),
    nativeUsed: native !== undefined,
  });
}
for (const entry of toolPathCases) {
  const native = acpHelpersOps.toolCallPathsNative(entry.locations, entry.inputValues);
  results.push({
    name: entry.name,
    pass: JSON.stringify(native) === JSON.stringify(entry.expected),
    nativeUsed: native !== undefined,
  });
}
const claimHit = claimApprovedEditNative(
  [
    { id: "e1", paths: ["/a"] },
    { id: "e2", paths: ["/b"] },
  ],
  ["/b"],
);
results.push({ name: "claim-hit", pass: claimHit === 1, nativeUsed: claimHit !== undefined });
const claimSingle = claimApprovedEditNative([{ id: "e1", paths: ["/a"] }], []);
results.push({ name: "claim-single-empty", pass: claimSingle === 0, nativeUsed: claimSingle !== undefined });
const claimNone = claimApprovedEditNative(
  [
    { id: "e1", paths: ["/a"] },
    { id: "e2", paths: ["/b"] },
  ],
  ["/z"],
);
results.push({ name: "claim-none", pass: claimNone === -1, nativeUsed: claimNone !== undefined });
const noUpdate = callsNoUpdateToolNative(
  [{ name: "openbot", tools: ["routine_no_update", "ask_user"] }],
  "mcp__openbot__routine_no_update",
);
results.push({ name: "no-update-yes", pass: noUpdate === true, nativeUsed: noUpdate !== undefined });
const noUpdateAbsent = callsNoUpdateToolNative(
  [{ name: "openbot", tools: ["ask_user"] }],
  "mcp__openbot__routine_no_update",
);
results.push({ name: "no-update-absent", pass: noUpdateAbsent === false, nativeUsed: noUpdateAbsent !== undefined });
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
  throw new Error(`${report.failed} acp helpers 6 case(s) differ. See ${join(outDir, "report.json")}`);
}
