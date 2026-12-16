import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { operations as subagentUpdatesOps } from "../src/backend/agent/subagent-updates-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "opencode-launch-native-e2e");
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
function check(name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: JSON.stringify(native) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
  });
}
check(
  "launch-note",
  parseNative(
    subagentUpdatesOps.noteOpenCodeLaunchNative({
      title: "Worker",
      prompt: "do it",
      hasSessionId: false,
      agentType: "explore",
      background: true,
    }),
  ),
  { title: "Worker", prompt: "do it", agentType: "explore", background: true },
);
check(
  "launch-note-session",
  subagentUpdatesOps.noteOpenCodeLaunchNative({
    title: "Worker",
    prompt: "do it",
    hasSessionId: true,
    agentType: null,
    background: false,
  }),
  "",
);
const marked = subagentUpdatesOps.markOpenCodeBackgroundNative({
  state: {
    turns: [
      [
        "turn-1",
        {
          subagents: [
            {
              id: "child-1",
              title: "W",
              agentType: null,
              prompt: null,
              status: "running",
              startedAt: "t0",
              endedAt: null,
              steps: [],
              error: null,
            },
          ],
          ended: false,
        },
      ],
    ],
    turnOf: [["child-1", "turn-1"]],
    aliases: [],
    streams: [],
  },
  metadataStatus: "running",
  sessionId: "child-1",
});
const markedChangeRaw = marked ? parseNative(marked.change) : null;
const markedChange = isDynamicRecord(markedChangeRaw) ? markedChangeRaw : null;
const markedFirst = Array.isArray(markedChange?.subagents) ? markedChange.subagents[0] : undefined;
results.push({
  name: "mark-background",
  pass: isDynamicRecord(markedFirst) && markedFirst.background === true,
  nativeUsed: marked !== undefined,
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
  throw new Error(`${report.failed} opencode launch case(s) differ. See ${join(outDir, "report.json")}`);
}
