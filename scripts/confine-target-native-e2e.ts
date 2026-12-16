import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { confineTargetNative } from "../src/backend/seatbelt-profile-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "confine-target-native-e2e");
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
  confineTargetNative({
    canConfine: true,
    sandboxExists: true,
    sandboxExec: "/usr/bin/sandbox-exec",
    profile: "(version 1)",
    target: { command: "ls", args: ["-la"] },
  }),
);
results.push({
  name: "confine-target",
  pass:
    isDynamicRecord(native) &&
    native.command === "/usr/bin/sandbox-exec" &&
    Array.isArray(native.args) &&
    native.args.join(" ") === "-p (version 1) ls -la" &&
    native.windowsVerbatimArguments === false,
  nativeUsed: native !== undefined,
});
const blocked = parseNative(
  confineTargetNative({
    canConfine: false,
    sandboxExists: false,
    sandboxExec: "/usr/bin/sandbox-exec",
    profile: "",
    target: { command: "ls", args: [] },
  }),
);
results.push({
  name: "confine-target-blocked",
  pass: isDynamicRecord(blocked) && blocked.error === "macOnly",
  nativeUsed: blocked !== undefined,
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
  throw new Error(`${report.failed} confine target case(s) differ. See ${join(outDir, "report.json")}`);
}
