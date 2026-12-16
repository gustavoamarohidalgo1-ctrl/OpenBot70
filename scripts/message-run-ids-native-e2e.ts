import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runIdOrigins, untakenRunId } from "../src/backend/message-run-ids";
import { runIdOriginsNative, untakenRunIdNative } from "../src/backend/message-run-ids-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "message-run-ids-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_MESSAGE_RUN_IDS_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_MESSAGE_RUN_IDS_DISABLED;
  const native = run();
  process.env.OPENBOT_MESSAGE_RUN_IDS_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_MESSAGE_RUN_IDS_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const untakenCases: Array<{ readonly id: string; readonly taken: readonly string[] }> = [
  { id: "0123abcd", taken: [] },
  { id: "0123abcd", taken: ["0123abcd"] },
  { id: "0123abcd", taken: ["0123abcd", "0123abcc"] },
  { id: "abc", taken: ["abc"] },
  { id: "zzzzzzzz", taken: ["zzzzzzzz"] },
  { id: "prefix-1234567g", taken: ["prefix-1234567g"] },
  { id: "  123456", taken: ["  123456"] },
  { id: "id+1234ab", taken: ["id+1234ab"] },
  { id: "id-1234ab", taken: ["id-1234ab"] },
];
for (const [index, entry] of untakenCases.entries()) {
  compare(`untaken-${index}`, () => untakenRunId(entry.id, new Set(entry.taken)));
}

compare("untaken-all-taken", () => untakenRunId("0123abcd", new Set(runIdOrigins("0123abcd"))));
compare("untaken-short-all", () => untakenRunId("abc", new Set(["abc", "00000abd"])));

const originCases: readonly string[] = [
  "0123abcd",
  "ABCDEF12",
  "short",
  "0123abcg",
  "0123abcd-extra",
  "  1234567",
  "",
  "12345678",
  "prefixffffffff",
];
for (const [index, id] of originCases.entries()) {
  compare(`origins-${index}`, () => runIdOrigins(id));
}

delete process.env.OPENBOT_MESSAGE_RUN_IDS_DISABLED;
results.push({
  name: "direct-untaken",
  pass:
    untakenRunIdNative("0123abcd", []) === "0123abcd" &&
    untakenRunIdNative("0123abcd", ["0123abcd"]) === "0123abcc" &&
    untakenRunIdNative("0123abcd", runIdOrigins("0123abcd")) === null,
});
results.push({
  name: "direct-origins",
  pass:
    runIdOriginsNative("0123abcd")?.length === 17 &&
    runIdOriginsNative("0123abcd")?.[0] === "0123abcd" &&
    runIdOriginsNative("0123abcd")?.[1] === "0123abcc" &&
    JSON.stringify(runIdOriginsNative("short")) === '["short"]',
});
process.env.OPENBOT_MESSAGE_RUN_IDS_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass: untakenRunIdNative("0123abcd", []) === undefined && runIdOriginsNative("0123abcd") === undefined,
});
delete process.env.OPENBOT_MESSAGE_RUN_IDS_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} message-run-ids case(s) differ. See ${join(outDir, "report.json")}`);
}
