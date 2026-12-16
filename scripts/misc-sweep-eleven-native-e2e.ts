import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { foldClaudePlanNative } from "../src/backend/agent/plan-updates-native";
import { operations as antigravityUsageOps } from "../src/backend/antigravity-usage-native";
import { operations as channelGraphOps } from "../src/backend/channel-graph-native";
import { operations as conversationSnapshotsOps } from "../src/backend/conversation-snapshots-native";
import {
  toCurrentKeysNative,
  withoutEmptyReplyIdsNative,
} from "../src/backend/database/legacy-conversation-message-native";
import { secretValuesNative } from "../src/backend/mcp-redaction-native";
import { pointerTargetNative } from "../src/backend/mcp-schema-loops-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-eleven-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(
  results,
  "own-label-strip",
  channelGraphOps.withoutOwnNameLabelNative({
    text: "Ada: hello there",
    name: "Ada",
    streaming: false,
    ownLabelWords: ["note", "reply"],
  }),
  "hello there",
);
push(
  results,
  "own-label-word",
  channelGraphOps.withoutOwnNameLabelNative({
    text: "**Ada note:** checklist done",
    name: "ada",
    streaming: false,
    ownLabelWords: ["note", "reply"],
  }),
  "checklist done",
);
push(
  results,
  "own-label-other",
  channelGraphOps.withoutOwnNameLabelNative({
    text: "Ben: hello",
    name: "Ada",
    streaming: false,
    ownLabelWords: ["note"],
  }),
  "Ben: hello",
);
push(results, "bucket-family-gemini", antigravityUsageOps.bucketFamilyNative("gemini-3-pro", "Gemini"), {
  key: "gemini",
  fallbackName: "Gemini",
  models: ["gemini"],
});
push(results, "bucket-family-other", antigravityUsageOps.bucketFamilyNative("custom-thing", " Work "), {
  key: "other:Work",
  fallbackName: "Work",
  models: [],
});
push(
  results,
  "pointer-target",
  parsed(pointerTargetNative({ a: { b: [1, 2, { c: 3 }] } }, "#/a/b/2", ["a", "b", "2"])),
  { c: 3 },
);
push(results, "pointer-target-escape", parsed(pointerTargetNative({ "a/b": { "~key": 9 } }, "#/a~1b", ["a~1b"])), {
  "~key": 9,
});
push(
  results,
  "without-empty-reply-ids",
  withoutEmptyReplyIdsNative({ id: "m1", replyToMessageId: "", exchange: { replyToMessageId: "" } }),
  { id: "m1", replyToMessageId: null, exchange: { replyToMessageId: null } },
);
push(
  results,
  "to-current-keys",
  toCurrentKeysNative({ kind: "bot", botId: "b1", nested: [{ kind: "bot" }] }, { botId: "agentId" }),
  { kind: "agent", agentId: "b1", nested: [{ kind: "agent" }] },
);
push(
  results,
  "provider-message-identity",
  parsed(
    conversationSnapshotsOps.providerMessageIdentityNative({
      turnId: "t1",
      itemType: "agentMessage",
      text: "hi",
      image: { model: "img", resolution: "1024", aspectRatio: "1:1" },
      video: null,
    }),
  ),
  ["t1", "agentMessage", "hi", { model: "img", resolution: null, aspectRatio: null }],
);
push(
  results,
  "fold-claude-plan",
  foldClaudePlanNative({
    createsHas: true,
    taskId: "task-9",
    toolUseId: "tool-1",
    stepsHas: true,
    steps: [
      ["tool-1", { text: "step" }],
      ["other", { text: "keep" }],
    ],
  }),
  [
    ["task-9", { text: "step" }],
    ["other", { text: "keep" }],
  ],
);
push(
  results,
  "secret-values",
  secretValuesNative([
    { envValues: ["abcd", "xy"], headerValues: ["headerval"], urlValues: ["tokenvalue"] },
    { envValues: ["abcd"], headerValues: [], urlValues: [] },
  ]),
  ["abcd", "headerval", "tokenvalue"],
);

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
  throw new Error(`${report.failed} misc sweep eleven case(s) differ. See ${join(outDir, "report.json")}`);
}
