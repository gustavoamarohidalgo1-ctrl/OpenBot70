import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { acceptedTypesNative } from "../src/backend/agent/schema-typed-arguments-native";
import { withinEditsNative } from "../src/backend/agent/unknown-agent-native";
import { operations as antigravityUsageOps } from "../src/backend/antigravity-usage-native";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("browser-snapshot-delivery");

import { telegramRecentFromRecentNative } from "../src/backend/messaging/telegram/telegram-chats-native";
import { operations as whatsappSessionOps } from "../src/backend/messaging/whatsapp/whatsapp-session-native";
import type { NativeRecord } from "../src/backend/native-request";
import { readPointerNative } from "../src/backend/webhook-trigger-native";
import { nearBackgroundNative, removeSpillNative } from "../src/backend/workflows/flat-background-values-native";
import { operations as workflowWalkTextOps } from "../src/backend/workflows/workflow-walk-text-native";

function deliveredStateNative(fields: NativeRecord<"DeliveredStateInput">): DynamicRecord | undefined {
  return callNative.select("record", {
    op: "deliveredState",
    ...fields,
    elements: fields.elements.map((entry) => [...entry]),
  });
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-twentytwo-native-e2e");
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
  "answer-changed-payload",
  workflowWalkTextOps.answerChangedPayloadNative({
    step: { id: "s1", nodeId: "n1", kind: "agent", settings: {}, sources: [] },
    basisKind: "run",
    settingsNull: false,
    nowPresent: true,
    nowKind: "agent",
    kindSame: true,
    nowFields: {},
    resolvedSettings: ["model"],
    inputsBasis: "",
    inputsCurrent: "",
    readsBefore: "r1",
    readsNow: "r2",
    beforePresent: true,
    edgesTo: [],
    sources: [],
  }),
  {
    step: { id: "s1", nodeId: "n1", kind: "agent", settings: {}, sources: [] },
    basisKind: "run",
    settingsNull: false,
    nowPresent: true,
    nowKind: "agent",
    kindSame: true,
    nowFields: {},
    resolvedSettings: ["model"],
    inputsBasis: "",
    inputsCurrent: "",
    readsBefore: "r1",
    readsNow: "r2",
    beforePresent: true,
    edgesTo: [],
    sources: [],
  },
);
push(results, "within-edits-close", withinEditsNative("abc", "abd", 1), true);
push(results, "within-edits-far", withinEditsNative("abc", "xyz", 1), false);
push(results, "within-edits-kitten", withinEditsNative("kitten", "sitting", 3), true);
push(results, "within-edits-empty", withinEditsNative("", "ab", 2), true);
push(results, "within-edits-zero", withinEditsNative("abc", "abd", 0), false);
const spillPixels = Buffer.from([200, 100, 50, 255, 10, 10, 10, 255]);
const spillOut = removeSpillNative({
  pixelsBase64: spillPixels.toString("base64"),
  width: 2,
  height: 1,
  reachedBase64: Buffer.from([1, 0]).toString("base64"),
  key: [128, 0, 0],
  reach: 2,
});
push(
  results,
  "remove-spill",
  spillOut ? [...Buffer.from(spillOut, "base64")] : undefined,
  [100, 100, 50, 255, 10, 10, 10, 255],
);
push(
  results,
  "near-background",
  nearBackgroundNative({
    reachedBase64: Buffer.from([0, 0, 1, 0]).toString("base64"),
    width: 2,
    height: 2,
    x: 0,
    y: 0,
    reach: 1,
  }),
  true,
);
push(
  results,
  "near-background-none",
  nearBackgroundNative({
    reachedBase64: Buffer.from([0, 0, 0, 0]).toString("base64"),
    width: 2,
    height: 2,
    x: 0,
    y: 0,
    reach: 1,
  }),
  false,
);
push(
  results,
  "telegram-recent",
  telegramRecentFromRecentNative({
    threadKey: "a",
    limit: 5,
    items: [
      { threadKey: "a", matches: true, entry: { id: "1", threadKey: "a", text: "x" } },
      { threadKey: "b", matches: true, entry: { id: "2", threadKey: "b" } },
      { threadKey: "a", matches: false, entry: { id: "3", threadKey: "a" } },
    ],
  }),
  [{ id: "1", text: "x" }],
);
push(
  results,
  "telegram-recent-zero-limit",
  telegramRecentFromRecentNative({
    threadKey: null,
    limit: 0,
    items: [
      { threadKey: "a", matches: true, entry: { id: "1", threadKey: "a" } },
      { threadKey: "b", matches: true, entry: { id: "2", threadKey: "b" } },
    ],
  }),
  [{ id: "1" }, { id: "2" }],
);
push(results, "read-pointer", parsed(readPointerNative({ a: [10, { b: 5 }] }, "/a/1/b")), 5);
push(results, "read-pointer-root", parsed(readPointerNative({ a: 1 }, "")), { a: 1 });
push(results, "read-pointer-missing", readPointerNative({ a: 1 }, "/a/9"), "undefined");
push(results, "read-pointer-escape", parsed(readPointerNative({ "a/b": 7 }, "/a~1b")), 7);
push(
  results,
  "usage-window",
  antigravityUsageOps.usageWindowNative({
    remaining: 0.25,
    remainingFinite: true,
    window: "5h",
    descriptionUndefined: true,
    resetMs: 1700018000000,
    resetValid: true,
    requestedAt: 1700000000000,
    fiveHourMins: 300,
    weeklyMins: 10080,
    toleranceMs: 60000,
    earliestMs: 946684800000,
  }),
  { usedPercent: 75, windowDurationMins: 300, resetsAt: 1700018000 },
);
push(
  results,
  "usage-window-untouched",
  antigravityUsageOps.usageWindowNative({
    remaining: 1,
    remainingFinite: true,
    window: "5h",
    descriptionUndefined: true,
    resetMs: 1700018000000,
    resetValid: true,
    requestedAt: 1700000000000,
    fiveHourMins: 300,
    weeklyMins: 10080,
    toleranceMs: 60000,
    earliestMs: 946684800000,
  }),
  { usedPercent: 0, windowDurationMins: 300, resetsAt: null },
);
push(results, "parse-version", parsed(whatsappSessionOps.parseVersionNative("[2, 3000, 10]")), [2, 3000, 10]);
push(results, "parse-version-empty", whatsappSessionOps.parseVersionNative(""), "null");
push(results, "parse-version-fraction", whatsappSessionOps.parseVersionNative("[2, 3.5, 1]"), "null");
push(results, "accepted-string", acceptedTypesNative({ type: "string" }), ["string"]);
push(results, "accepted-union", acceptedTypesNative({ anyOf: [{ type: "number" }, { type: ["boolean", "null"] }] }), [
  "number",
  "boolean",
  "null",
]);
push(results, "accepted-null-branch", acceptedTypesNative({ type: "string", anyOf: [{}] }), null);
push(
  results,
  "delivered-state",
  deliveredStateNative({
    threadId: "t1",
    turnId: "u1",
    revision: 3,
    url: "https://example.com",
    text: "txt",
    elements: [
      ["r1", "R1", "body1"],
      ["r2", "R2", "body2"],
    ],
  }),
  {
    threadId: "t1",
    turnId: "u1",
    revision: 3,
    url: "https://example.com",
    elements: [
      ["r1", { ref: "R1", body: "body1" }],
      ["r2", { ref: "R2", body: "body2" }],
    ],
    text: "txt",
  },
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
  throw new Error(`${report.failed} misc sweep twentytwo case(s) differ. See ${join(outDir, "report.json")}`);
}
