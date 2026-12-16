import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-2-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cycleKeys = ["a", "b", "a", "b", "a", "b"];
const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({ name, pass: native === expected, nativeUsed: native !== undefined });
}
check("cycle-true", acpHelpersOps.repeatsCycleNative(cycleKeys, 2), true);
check("cycle-false", acpHelpersOps.repeatsCycleNative(["a", "b", "c"], 2), false);
check(
  "steps-loop",
  acpHelpersOps.repeatsStepsNative(
    Array.from({ length: 15 }, () => "x"),
    Array.from({ length: 15 }, () => true),
  ),
  "error.agent.toolLoopStopped",
);
check(
  "steps-repeat",
  acpHelpersOps.repeatsStepsNative(
    Array.from({ length: 16 }, (_, index) => (index % 2 === 0 ? "a" : "b")),
    Array.from({ length: 16 }, () => false),
  ),
  "error.agent.repeatedStepStopped",
);
check("steps-none", acpHelpersOps.repeatsStepsNative(["a", "b", "c"], [false, false, false]), "");
check("confined-command", acpHelpersOps.runsConfinedCommandNative("command", false, false), true);
check("confined-named-server", acpHelpersOps.runsConfinedCommandNative("command", true, true), false);
check("confined-other-kind", acpHelpersOps.runsConfinedCommandNative("permissions", false, false), false);
check("quiet-yes", acpHelpersOps.endsQuietNative('{"status":"quiet"}'), true);
check("quiet-no", acpHelpersOps.endsQuietNative('{"status":"shown"}'), false);
check("quiet-unparsable", acpHelpersOps.endsQuietNative("not json"), false);
check("quiet-none", acpHelpersOps.endsQuietNative(null), false);
check(
  "background-job",
  acpHelpersOps.startsBackgroundTaskNative({
    jobId: "j1",
    status: null,
    sessionId: null,
    shellId: null,
    jobsWake: true,
  }),
  true,
);
check(
  "background-running",
  acpHelpersOps.startsBackgroundTaskNative({
    jobId: null,
    status: "running",
    sessionId: "s1",
    shellId: null,
    jobsWake: false,
  }),
  true,
);
check(
  "background-none",
  acpHelpersOps.startsBackgroundTaskNative({
    jobId: null,
    status: "done",
    sessionId: null,
    shellId: null,
    jobsWake: true,
  }),
  false,
);
check("detail-first", acpHelpersOps.failureDetailNative([null, "details here", "detail", null, null]), "details here");
check("detail-empty-first", acpHelpersOps.failureDetailNative(["", "second", null, null, null]), "");
check("detail-none", acpHelpersOps.failureDetailNative([null, null, null, null, null]), "");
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
  throw new Error(`${report.failed} acp helpers 2 case(s) differ. See ${join(outDir, "report.json")}`);
}
