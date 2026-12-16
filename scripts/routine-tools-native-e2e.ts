import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  routineListInstruction,
  routineToolAgentId,
  routineToolArguments,
  routineToolCheckScript,
  routineToolCreatedCheckScript,
  routineToolPolicies,
  routineToolRunPlace,
  routineToolSchedule,
  routineToolString,
  siteToolString,
} from "../src/backend/agent/routine-tools";
import {
  callNative,
  ROUTINE_LIST_INSTRUCTION_PREVIEW,
  routineToolCheckScriptNative,
  routineToolCreatedCheckScriptNative,
  routineToolPoliciesNative,
  routineToolRunPlaceNative,
  routineToolScheduleNative,
  routineToolStringNative,
  operations as routineToolsOps,
  siteToolStringNative,
} from "../src/backend/agent/routine-tools-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "routine-tools-native-e2e");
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

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };

function outcome(run: () => unknown): Outcome {
  try {
    return { ok: true, value: run() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? `${error.name}:${error.message}` : "unknown" };
  }
}

function sameOutcome(left: Outcome, right: Outcome): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function check(name: string, run: () => unknown, nativeRun: () => unknown, nativeExpected: boolean): void {
  process.env.OPENBOT_ROUTINE_TOOLS_DISABLED = "1";
  const expected = outcome(run);
  delete process.env.OPENBOT_ROUTINE_TOOLS_DISABLED;
  let nativeUsed = false;
  let nativeOutcome: Outcome | undefined;
  try {
    const nativeValue = nativeRun();
    nativeUsed = nativeValue !== undefined;
    nativeOutcome = { ok: true, value: nativeValue };
  } catch (error) {
    nativeUsed = true;
    nativeOutcome = {
      ok: false,
      error: error instanceof Error ? `${error.name}:${error.message}` : "unknown",
    };
  }
  record(
    name,
    sameOutcome(outcome(run), expected) &&
      (nativeExpected ? nativeOutcome !== undefined && sameOutcome(nativeOutcome, expected) : !nativeUsed),
    nativeUsed,
  );
}

const missingArguments = { kind: "notRecord" };
for (const { name, value, allowed, expected } of [
  { name: "valid", value: { name: "x", extra: 1 }, allowed: ["name", "extra"], expected: { kind: "ok" } },
  {
    name: "unexpected",
    value: { name: "x", nope: 1 },
    allowed: ["name"],
    expected: { kind: "unexpected", key: "nope" },
  },
  { name: "not-record", value: "junk", allowed: [], expected: missingArguments },
  { name: "array", value: [1], allowed: [], expected: missingArguments },
  { name: "null", value: null, allowed: [], expected: missingArguments },
]) {
  const keys = isDynamicRecord(value) ? Object.keys(value) : [];
  const native = callNative.api.toolArguments(isDynamicRecord(value), keys, allowed);
  const expectedResult: Outcome =
    expected.kind === "ok"
      ? { ok: true, value }
      : {
          ok: false,
          error:
            expected.kind === "unexpected"
              ? "Error:Unexpected routine argument: nope."
              : "Error:Routine tool arguments are required.",
        };
  const run = () => routineToolArguments(value, allowed);
  process.env.OPENBOT_ROUTINE_TOOLS_DISABLED = "1";
  const disabled = outcome(run);
  delete process.env.OPENBOT_ROUTINE_TOOLS_DISABLED;
  record(
    `args:${name}`,
    sameOutcome(disabled, expectedResult) &&
      sameOutcome(outcome(run), expectedResult) &&
      JSON.stringify(native) === JSON.stringify(expected),
    native !== undefined,
  );
}

check(
  "string:valid-untrimmed",
  () => routineToolString("  padded  ", "name", 20, "required."),
  () => routineToolStringNative("  padded  ", "name", 20, "required."),
  true,
);
check(
  "string:blank",
  () => routineToolString("   ", "name", 20, "required."),
  () => routineToolStringNative("   ", "name", 20, "required."),
  true,
);
check(
  "string:nonstring",
  () => routineToolString(42, "name", 20, "required."),
  () => routineToolStringNative(42, "name", 20, "required."),
  true,
);
check(
  "string:too-long",
  () => routineToolString("123456", "name", 5, "required."),
  () => routineToolStringNative("123456", "name", 5, "required."),
  true,
);
check(
  "string:at-limit",
  () => routineToolString("12345", "name", 5, "required."),
  () => routineToolStringNative("12345", "name", 5, "required."),
  true,
);
check(
  "string:nonascii-fallback",
  () => routineToolString("café", "name", 20, "required."),
  () => routineToolStringNative("café", "name", 20, "required."),
  false,
);
check(
  "site:trimmed",
  () => siteToolString("  value  ", "url", 20),
  () => siteToolStringNative("  value  ", "url", 20),
  true,
);
check(
  "site:blank",
  () => siteToolString(" ", "url", 20),
  () => siteToolStringNative(" ", "url", 20),
  true,
);
check(
  "site:too-long",
  () => siteToolString("123456", "url", 5),
  () => siteToolStringNative("123456", "url", 5),
  true,
);

check(
  "agent-id:default-sender",
  () => routineToolAgentId({}, "sender-1"),
  () => routineToolAgentId({}, "sender-1"),
  true,
);
check(
  "agent-id:explicit",
  () => routineToolAgentId({ agentId: "agent-9" }, "sender-1"),
  () => routineToolAgentId({ agentId: "agent-9" }, "sender-1"),
  true,
);
check(
  "agent-id:blank-throws",
  () => routineToolAgentId({ agentId: " " }, "sender-1"),
  () => routineToolAgentId({ agentId: " " }, "sender-1"),
  true,
);

check(
  "policies:both",
  () => routineToolPolicies({ limitPolicy: "wait", missedPolicy: "run-once" }),
  () => routineToolPoliciesNative({ limitPolicy: "wait", missedPolicy: "run-once" }),
  true,
);
check(
  "policies:one",
  () => routineToolPolicies({ missedPolicy: "skip" }),
  () => routineToolPoliciesNative({ missedPolicy: "skip" }),
  true,
);
check(
  "policies:bad-limit",
  () => routineToolPolicies({ limitPolicy: "nope" }),
  () => routineToolPoliciesNative({ limitPolicy: "nope" }),
  true,
);
check(
  "policies:bad-missed",
  () => routineToolPolicies({ missedPolicy: "later" }),
  () => routineToolPoliciesNative({ missedPolicy: "later" }),
  true,
);
check(
  "policies:nonstring",
  () => routineToolPolicies({ limitPolicy: 5 }),
  () => routineToolPoliciesNative({ limitPolicy: 5 }),
  true,
);
check(
  "runplace:absent",
  () => routineToolRunPlace({}),
  () => routineToolRunPlaceNative({}),
  true,
);
check(
  "runplace:valid",
  () => routineToolRunPlace({ runIn: "thread" }),
  () => routineToolRunPlaceNative({ runIn: "thread" }),
  true,
);
check(
  "runplace:bad",
  () => routineToolRunPlace({ runIn: "elsewhere" }),
  () => routineToolRunPlaceNative({ runIn: "elsewhere" }),
  true,
);

check(
  "created-script:absent",
  () => routineToolCreatedCheckScript({}),
  () => routineToolCreatedCheckScriptNative({}),
  true,
);
check(
  "created-script:valid",
  () => routineToolCreatedCheckScript({ checkScript: "check.js" }),
  () => routineToolCreatedCheckScriptNative({ checkScript: "check.js" }),
  true,
);
check(
  "created-script:folder",
  () => routineToolCreatedCheckScript({ checkScript: "folder/check.js" }),
  () => routineToolCreatedCheckScriptNative({ checkScript: "folder/check.js" }),
  true,
);
check(
  "created-script:dotdot",
  () => routineToolCreatedCheckScript({ checkScript: "a..b.js" }),
  () => routineToolCreatedCheckScriptNative({ checkScript: "a..b.js" }),
  true,
);
check(
  "check-script:null-value",
  () => routineToolCheckScript({ checkScript: null }),
  () => routineToolCheckScriptNative({ checkScript: null }),
  true,
);
check(
  "check-script:empty-string",
  () => routineToolCheckScript({ checkScript: "" }),
  () => routineToolCheckScriptNative({ checkScript: "" }),
  true,
);
check(
  "check-script:valid",
  () => routineToolCheckScript({ checkScript: "my-script_2.mjs" }),
  () => routineToolCheckScriptNative({ checkScript: "my-script_2.mjs" }),
  true,
);
check(
  "check-script:nonstring",
  () => routineToolCheckScript({ checkScript: 42 }),
  () => routineToolCheckScriptNative({ checkScript: 42 }),
  true,
);

const anchor = "2026-12-01T00:00:00Z";
check(
  "schedule:interval-too-small",
  () => routineToolSchedule({ kind: "interval", amount: 2, unit: "minutes", anchorAt: anchor }),
  () => routineToolScheduleNative({ kind: "interval", amount: 2, unit: "minutes", anchorAt: anchor }),
  true,
);
check(
  "schedule:interval-at-minimum",
  () => routineToolSchedule({ kind: "interval", amount: 3, unit: "minutes", anchorAt: anchor }),
  () => routineToolScheduleNative({ kind: "interval", amount: 3, unit: "minutes", anchorAt: anchor }),
  true,
);
check(
  "schedule:interval-hours",
  () => routineToolSchedule({ kind: "interval", amount: 1, unit: "hours", anchorAt: anchor }),
  () => routineToolScheduleNative({ kind: "interval", amount: 1, unit: "hours", anchorAt: anchor }),
  true,
);
check(
  "schedule:advanced-too-small",
  () =>
    routineToolSchedule({
      kind: "advanced",
      months: [1],
      days: { kind: "every-day" },
      time: { kind: "every", amount: 2, unit: "minutes" },
    }),
  () =>
    routineToolScheduleNative({
      kind: "advanced",
      months: [1],
      days: { kind: "every-day" },
      time: { kind: "every", amount: 2, unit: "minutes" },
    }),
  true,
);
check(
  "schedule:advanced-at-time",
  () =>
    routineToolSchedule({
      kind: "advanced",
      months: [1, 2],
      days: { kind: "days-of-week", days: [1, 3] },
      time: { kind: "at-time", time: "09:30" },
    }),
  () =>
    routineToolScheduleNative({
      kind: "advanced",
      months: [1, 2],
      days: { kind: "days-of-week", days: [1, 3] },
      time: { kind: "at-time", time: "09:30" },
    }),
  true,
);
check(
  "schedule:daily-ok",
  () => routineToolSchedule({ kind: "daily", time: "08:00" }),
  () => routineToolScheduleNative({ kind: "daily", time: "08:00" }),
  true,
);
check(
  "schedule:invalid-fallback",
  () => routineToolSchedule({ kind: "interval", amount: 0, unit: "minutes", anchorAt: anchor }),
  () => routineToolScheduleNative({ kind: "interval", amount: 0, unit: "minutes", anchorAt: anchor }),
  false,
);

for (const { name, text } of [
  { name: "short", text: "short text" },
  { name: "exactly-1000", text: "x".repeat(1000) },
  { name: "truncated", text: "x".repeat(1001) },
  { name: "long", text: "y".repeat(2500) },
  { name: "nonascii-fallback", text: `café ${"z".repeat(100)}` },
]) {
  const instruction = text.slice(0, 1000);
  const expected =
    text.length > 1000 ? { instruction, instructionTruncated: true, instructionLength: text.length } : { instruction };
  const expectedNative =
    text.length > 1000
      ? { instruction, truncated: true, instructionLength: text.length }
      : { instruction, truncated: false };
  const native = callNative.api.listInstruction(text, ROUTINE_LIST_INSTRUCTION_PREVIEW);
  process.env.OPENBOT_ROUTINE_TOOLS_DISABLED = "1";
  const disabled = routineListInstruction(text);
  delete process.env.OPENBOT_ROUTINE_TOOLS_DISABLED;
  record(
    `list-instruction:${name}`,
    JSON.stringify(disabled) === JSON.stringify(expected) &&
      JSON.stringify(routineListInstruction(text)) === JSON.stringify(expected) &&
      JSON.stringify(native) === JSON.stringify(expectedNative),
    native !== undefined,
  );
}

record(
  "read-result-note",
  routineToolsOps.readResultNoteNative(true, 500) ===
    "This answer stops at the first 500 rows. Count with SELECT count(*), or narrow the query with WHERE, LIMIT, and OFFSET." &&
    routineToolsOps.readResultNoteNative(false, 500) === null,
  true,
);

record(
  "commit-co-author-results",
  JSON.stringify(
    routineToolsOps.commitCoAuthorResultNative({
      stage: "unchanged",
      enabled: true,
      settingPlace: "PLACE",
      trailer: "T",
    }),
  ) === '{"status":"unchanged","enabled":true}' &&
    routineToolsOps.commitCoAuthorResultNative({
      stage: "cancelled",
      enabled: true,
      settingPlace: "PLACE",
      trailer: "T",
    })?.next === "Nobody answered the card, so the setting did not change." &&
    routineToolsOps.commitCoAuthorResultNative({
      stage: "changed",
      enabled: false,
      settingPlace: "PLACE",
      trailer: "Co-authored-by: X",
    })?.next ===
      'Agents no longer add the trailer. Do not add it in this turn either: "Co-authored-by: X". The commits made before keep it; change them only when the user asks. The user can change it in PLACE.',
  true,
);

results.push({
  name: "interval-and-problem-detail",
  pass:
    routineToolsOps.intervalMinutesNative(2, "hours") === 120 &&
    routineToolsOps.intervalMinutesNative(3, "days") === 4320 &&
    routineToolsOps.intervalMinutesNative(5, "minutes") === 5 &&
    routineToolsOps.scheduleProblemDetailNative(["a", "b"]) === "a; b." &&
    routineToolsOps.scheduleProblemDetailNative([]) === null &&
    (routineToolsOps.scheduleProblemDetailNative(["x".repeat(700)])?.length ?? 0) === 600,
  nativeUsed: true,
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
  throw new Error(`${report.failed} routine tool case(s) differ. See ${join(outDir, "report.json")}`);
}
