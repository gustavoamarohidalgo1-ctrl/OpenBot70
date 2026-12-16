import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { guidanceLinesNative } from "../src/backend/messaging/messaging-prompt-text-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "guidance-lines-native-e2e");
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
const direct = parseNative(
  guidanceLinesNative({
    platform: "whatsapp",
    isDirect: true,
    workspace: "WhatsApp chat",
    quietAnswer: "NO_REPLY",
    mention: null,
    memoryLines: [],
  }),
);
results.push({
  name: "guidance-whatsapp-direct",
  pass:
    Array.isArray(direct) &&
    direct.length === 6 &&
    direct[3]?.includes("every conversation of this WhatsApp chat sees") === true &&
    direct[5]?.includes("nothing is posted") === true,
  nativeUsed: direct !== undefined,
});
const group = parseNative(
  guidanceLinesNative({
    platform: "slack",
    isDirect: false,
    workspace: "Slack channel",
    quietAnswer: "NO_REPLY",
    mention: "MENTION-LINE",
    memoryLines: ["MEM-1"],
  }),
);
results.push({
  name: "guidance-slack-group",
  pass:
    Array.isArray(group) &&
    group.includes("MENTION-LINE") &&
    group.includes("MEM-1") &&
    group.some((line) => line.includes("answer only NO_REPLY")),
  nativeUsed: group !== undefined,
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
  throw new Error(`${report.failed} guidance lines case(s) differ. See ${join(outDir, "report.json")}`);
}
