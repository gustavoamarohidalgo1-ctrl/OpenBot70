import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { routineNoticeEventNative, workflowNoticeEventNative } from "../src/backend/notice-events-native";
import { routineFlowNoticeEvent } from "../src/backend/routine-flows/routine-flows";
import { routineResultNoticeEvent } from "../src/backend/routine-results/routine-results";
import { workflowNoticeEvent } from "../src/backend/workflows/workflows";

const outDir = join(import.meta.dir, "..", ".openbot-build", "notice-events-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const types = [
  "turn-completed",
  "queue-changed",
  "routines-changed",
  "workflows-changed",
  "agent-access-changed",
] as const;
const results: CaseResult[] = [];
for (const eventType of types) {
  process.env.OPENBOT_NOTICE_EVENTS_DISABLED = "1";
  const expectedRoutine = routineResultNoticeEvent({ type: eventType });
  const expectedFlow = routineFlowNoticeEvent({ type: eventType });
  const expectedWorkflow = workflowNoticeEvent({ type: eventType });
  delete process.env.OPENBOT_NOTICE_EVENTS_DISABLED;
  const nativeRoutine = routineNoticeEventNative(eventType);
  const nativeWorkflow = workflowNoticeEventNative(eventType);
  const wiredRoutine = routineResultNoticeEvent({ type: eventType });
  const wiredFlow = routineFlowNoticeEvent({ type: eventType });
  const wiredWorkflow = workflowNoticeEvent({ type: eventType });
  process.env.OPENBOT_NOTICE_EVENTS_DISABLED = "1";
  const fallbackRoutine = routineResultNoticeEvent({ type: eventType });
  const fallbackFlow = routineFlowNoticeEvent({ type: eventType });
  const fallbackWorkflow = workflowNoticeEvent({ type: eventType });
  delete process.env.OPENBOT_NOTICE_EVENTS_DISABLED;
  const pass =
    wiredRoutine === expectedRoutine &&
    wiredFlow === expectedFlow &&
    wiredWorkflow === expectedWorkflow &&
    fallbackRoutine === expectedRoutine &&
    fallbackFlow === expectedFlow &&
    fallbackWorkflow === expectedWorkflow &&
    nativeRoutine === expectedRoutine &&
    nativeWorkflow === expectedWorkflow &&
    expectedRoutine === expectedFlow;
  results.push({
    name: eventType,
    pass,
    nativeUsed: nativeRoutine !== undefined && nativeWorkflow !== undefined,
  });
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
  throw new Error(`${report.failed} notice events case(s) differ. See ${join(outDir, "report.json")}`);
}
