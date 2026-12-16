import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compactMapNative, uniqueBranchesNative } from "../src/backend/agent/advertised-json-schema-native";
import { writesNoAnswerNative } from "../src/backend/agent/kept-quiet-answer-native";
import { foldClaudePlanNative } from "../src/backend/agent/plan-updates-native";
import { vaultRequestValueNative } from "../src/backend/agent/prompts-native";
import { operations as providerRuntimeOps } from "../src/backend/agent/provider-runtime-native";
import { withFilesNative } from "../src/backend/agent-history-transfer-native";
import { operations as agentServiceOps } from "../src/backend/agent-service-native";
import { operations as antigravityUsageOps } from "../src/backend/antigravity-usage-native";
import { browserBrandHeaderNative } from "../src/backend/browser-identity-native";
import { operations as browserPolicyOps } from "../src/backend/browser-policy-native";
import { operations as channelGraphOps } from "../src/backend/channel-graph-native";
import { operations as cliShapesOps } from "../src/backend/cli-shapes-native";
import { operations as conversationSnapshotsOps } from "../src/backend/conversation-snapshots-native";
import { operations as crmStoreOps } from "../src/backend/crm/crm-store-native";
import {
  toCurrentKeysNative,
  withoutEmptyReplyIdsNative,
} from "../src/backend/database/legacy-conversation-message-native";
import { secretValuesNative } from "../src/backend/mcp-redaction-native";
import { pointerTargetNative } from "../src/backend/mcp-schema-loops-native";
import { nativeAdapter } from "../src/backend/native-request";

const kimiUsageOps = nativeAdapter("kimi-usage").api;
const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-thirteen-native-e2e");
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
  "detail-window",
  kimiUsageOps.detailWindowNative({
    decoded: true,
    limit: 200,
    used: null,
    remaining: 50,
    windowDurationMins: 300,
    resetMs: 1767225600000,
  }),
  { usedPercent: 75, windowDurationMins: 300, resetsAt: 1767225600 },
);
push(
  results,
  "detail-window-invalid-limit",
  kimiUsageOps.detailWindowNative({
    decoded: true,
    limit: 0,
    used: 5,
    remaining: null,
    windowDurationMins: 300,
    resetMs: null,
  }),
  null,
);
push(
  results,
  "decode-details",
  crmStoreOps.decodeDetailsNative({ keep: "yes", num: 3, obj: { nested: true }, bool: true }),
  {
    keep: "yes",
    num: 3,
  },
);
push(
  results,
  "valid-language-tags",
  browserPolicyOps.validLanguageTagsNative(["en-US", "englishhh", "x"], ["en-US", "englishhh", null]),
  ["en-US"],
);
push(
  results,
  "brand-header-even",
  browserBrandHeaderNative({
    chromeVersion: "120.0.0.0",
    full: false,
    greaseVersions: ["8", "99", "24"],
    greaseCharacters: [" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_"],
  }),
  '"Not_A Brand";v="8", "Chromium";v="120"',
);
push(
  results,
  "codex-certificates",
  agentServiceOps.codexCommandCertificatesNative({ hasCertFile: false, hasCertDir: false, file: "/certs/ca.pem" }),
  { SSL_CERT_FILE: "/certs/ca.pem" },
);
push(
  results,
  "codex-certificates-present",
  agentServiceOps.codexCommandCertificatesNative({ hasCertFile: true, hasCertDir: false, file: "/certs/ca.pem" }),
  {},
);
push(
  results,
  "with-files",
  withFilesNative(
    {
      id: "m1",
      attachments: [
        { id: "a1", name: "old.png" },
        { id: "a2", name: "keep.png" },
      ],
    },
    { a1: { id: "a1", name: "new.png" } },
  ),
  {
    id: "m1",
    attachments: [
      { id: "a1", name: "new.png" },
      { id: "a2", name: "keep.png" },
    ],
  },
);
const transfer = { text: "ñ".repeat(40_000) };
push(results, "with-files-utf8-retry", withFilesNative(transfer, {}), transfer);
const oversized = withFilesNative({ text: "ñ".repeat(540_000) }, {});
results.push({ name: "with-files-limit", pass: oversized === undefined, nativeUsed: oversized !== undefined });
push(results, "writes-no-answer", writesNoAnswerNative([{ ok: true }, { ok: true }]), true);
push(results, "writes-no-answer-false", writesNoAnswerNative([{ ok: true }, { ok: false }]), false);
push(
  results,
  "vault-request-value",
  vaultRequestValueNative({
    field: "notes",
    expiryText: null,
    secretFields: ["password"],
    args: { notes: "  hello  " },
  }),
  "hello",
);
push(
  results,
  "vault-request-secret",
  vaultRequestValueNative({
    field: "password",
    expiryText: null,
    secretFields: ["password"],
    args: { password: "hunter2" },
  }),
  null,
);
push(
  results,
  "compact-map",
  compactMapNative([
    { name: "a", has: true, value: 1 },
    { name: "b", has: false, value: null },
  ]),
  { a: 1 },
);
push(results, "unique-branches", uniqueBranchesNative([{ x: 1 }, { x: 1 }, { y: 2 }]), [{ x: 1 }, { y: 2 }]);
push(
  results,
  "spawn-block",
  cliShapesOps.isWindowsSpawnBlockNative({ isWindows: true, isRecord: true, code: "UNKNOWN", syscall: "spawn foo" }),
  true,
);
push(
  results,
  "own-label-strip",
  channelGraphOps.withoutOwnNameLabelNative({
    text: "Ada: hello there",
    name: "Ada",
    streaming: false,
    ownLabelWords: ["note"],
  }),
  "hello there",
);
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
push(
  results,
  "without-empty-reply-ids",
  withoutEmptyReplyIdsNative({ id: "m1", replyToMessageId: "", exchange: { replyToMessageId: "" } }),
  { id: "m1", replyToMessageId: null, exchange: { replyToMessageId: null } },
);
push(results, "to-current-keys", toCurrentKeysNative({ kind: "bot", botId: "b1" }, { botId: "agentId" }), {
  kind: "agent",
  agentId: "b1",
});
push(
  results,
  "provider-message-identity",
  parsed(
    conversationSnapshotsOps.providerMessageIdentityNative({
      turnId: "t1",
      itemType: "agentMessage",
      text: "hi",
      image: { model: "img" },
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
push(
  results,
  "account-changed",
  providerRuntimeOps.accountChangedNative(
    { type: "oauth", email: "a@example.com", organization: "org1", planType: "pro" },
    { type: "oauth", email: "a@example.com", organization: "org1", planType: "pro" },
  ),
  false,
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
  throw new Error(`${report.failed} misc sweep thirteen case(s) differ. See ${join(outDir, "report.json")}`);
}
