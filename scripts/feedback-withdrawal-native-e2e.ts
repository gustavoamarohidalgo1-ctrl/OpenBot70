import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type FeedbackCardAction,
  feedbackCardDecisionNative,
  feedbackCardTitleNative,
  feedbackSnapshotHitsNative,
  feedbackStoredHitsNative,
} from "../src/backend/agent/feedback-withdrawal-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "feedback-withdrawal-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const decisionCases: Array<{
  name: string;
  input: Parameters<typeof feedbackCardDecisionNative>[0];
  expected: FeedbackCardAction;
}> = [
  {
    name: "no-target",
    input: { hasTarget: false, hasIssue: false, withdrawn: false },
    expected: "notFound",
  },
  {
    name: "no-issue",
    input: { hasTarget: true, hasIssue: false, withdrawn: false },
    expected: "notFound",
  },
  {
    name: "no-issue-withdrawn-flag",
    input: { hasTarget: true, hasIssue: false, withdrawn: true },
    expected: "notFound",
  },
  {
    name: "already-withdrawn",
    input: { hasTarget: true, hasIssue: true, withdrawn: true },
    expected: "withdrawn",
  },
  {
    name: "withdraw",
    input: { hasTarget: true, hasIssue: true, withdrawn: false },
    expected: "withdraw",
  },
  {
    name: "no-target-with-issue",
    input: { hasTarget: false, hasIssue: true, withdrawn: false },
    expected: "notFound",
  },
];

for (const entry of decisionCases) {
  const native = feedbackCardDecisionNative(entry.input);
  record(`decision:${entry.name}`, native === entry.expected, native !== undefined);
}

const titleCases: Array<{ text: string; prefix: string; expected: string }> = [
  { text: "Report sent: Broken login", prefix: "Report sent: ", expected: "Broken login" },
  { text: "Other text", prefix: "Report sent: ", expected: "Other text" },
  { text: "Report sent: ", prefix: "Report sent: ", expected: "" },
  { text: "", prefix: "Report sent: ", expected: "" },
  { text: "Report sent", prefix: "Report sent: ", expected: "Report sent" },
];

for (const entry of titleCases) {
  const native = feedbackCardTitleNative(entry.text, entry.prefix);
  record(`title:${JSON.stringify(entry.text)}`, native === entry.expected, native !== undefined);
}

const snapshotCases: Array<{ hits: boolean[]; expected: number[] }> = [
  { hits: [], expected: [] },
  { hits: [false, false], expected: [] },
  { hits: [true, false, true], expected: [0, 2] },
  { hits: [true, true], expected: [0, 1] },
];

for (const entry of snapshotCases) {
  const native = feedbackSnapshotHitsNative(entry.hits);
  record(`snapshot:${entry.hits.join(",")}`, same(native, entry.expected), native !== undefined);
}

const storedCases: Array<{
  name: string;
  ids: string[];
  hits: boolean[];
  snapshotHitIds: string[];
  expected: number[];
}> = [
  {
    name: "all-hit",
    ids: ["a", "b", "c"],
    hits: [true, true, true],
    snapshotHitIds: [],
    expected: [0, 1, 2],
  },
  {
    name: "snapshot-skips",
    ids: ["a", "b", "c"],
    hits: [true, true, true],
    snapshotHitIds: ["b"],
    expected: [0, 2],
  },
  {
    name: "duplicate-ids-dedupe",
    ids: ["a", "b", "a", "c", "b"],
    hits: [true, true, true, false, true],
    snapshotHitIds: [],
    expected: [0, 1],
  },
  {
    name: "no-hits",
    ids: ["a", "b"],
    hits: [false, false],
    snapshotHitIds: [],
    expected: [],
  },
  {
    name: "card-first-then-stored-dup",
    ids: ["card", "stored-1", "card"],
    hits: [true, true, true],
    snapshotHitIds: ["stored-1"],
    expected: [0],
  },
];

for (const entry of storedCases) {
  const native = feedbackStoredHitsNative(entry.ids, entry.hits, entry.snapshotHitIds);
  record(`stored:${entry.name}`, same(native, entry.expected), native !== undefined);
}

const nonascii = feedbackCardTitleNative("Report sent: café bug", "Report sent: ");
record("title:nonascii-fallback", nonascii === undefined, false);

process.env.OPENBOT_FEEDBACK_WITHDRAWAL_DISABLED = "1";
const disabledDecision = feedbackCardDecisionNative({
  hasTarget: true,
  hasIssue: true,
  withdrawn: false,
});
const disabledHits = feedbackSnapshotHitsNative([true]);
delete process.env.OPENBOT_FEEDBACK_WITHDRAWAL_DISABLED;
record("disabled:facade-fallback", disabledDecision === undefined && disabledHits === undefined, false);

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
  throw new Error(`${report.failed} feedback withdrawal case(s) differ. See ${join(outDir, "report.json")}`);
}
