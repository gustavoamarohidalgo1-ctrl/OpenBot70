import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { avatarHueChangedNative, createRecordFieldsNative } from "../src/backend/agent-store-native";
import { operations as appServerClientOps } from "../src/backend/app-server-client-native";
import { advanceDecisionNative } from "../src/backend/browser-script-native";
import { operations as channelStoreOps } from "../src/backend/channel-store-native";
import { openTurnFieldsNative } from "../src/backend/pi-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-sixtynine-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(results, "unread-cached", channelStoreOps.unreadCountDecisionNative({ keptValue: 7, dbCount: null, keep: true }), {
  code: "cached",
  count: 7,
  cacheStore: true,
});
push(
  results,
  "warn-sandbox-clear",
  appServerClientOps.warnSandboxDecisionNative({
    paramsValid: true,
    isCompleted: true,
    turnMatchesWarning: true,
    itemGuardPass: false,
  }),
  { code: "clearWarning" },
);
push(
  results,
  "advance-stuck",
  advanceDecisionNative({ jobsErrorPresent: false, promisePresent: false, stateType: null }),
  { code: "stuck" },
);
push(results, "avatar-hue-changed", avatarHueChangedNative({ draftAvatarHue: 10, previousAvatarHue: 20 }), {
  changed: true,
});
push(
  results,
  "create-record-fields",
  createRecordFieldsNative({
    id: "a1",
    name: "N",
    title: "T",
    description: "D",
    agentsRoot: "/agents",
    defaultProvider: "claude",
    defaultModel: "m1",
    defaultReasoningEffort: "high",
    defaultAccess: "full",
    newAgentPreview: "prev",
  }),
  {
    id: "a1",
    name: "N",
    title: "T",
    description: "D",
    notifications: true,
    provider: "claude",
    model: "m1",
    reasoningEffort: "high",
    access: "full",
    computerUse: true,
    threadId: null,
    workspacePath: "/agents/a1",
    preview: "prev",
    avatarSeed: "a1",
    avatarHue: null,
    avatarUrl: null,
  },
);
push(
  results,
  "open-turn-fields",
  openTurnFieldsNative({ id: "t1", startedAtSeconds: 1.5, lastActivityMs: 2000, unprompted: true }),
  {
    turn: {
      id: "t1",
      startedAt: 1.5,
      messageIndex: 0,
      items: {},
      stopped: false,
      failure: null,
      failureCause: null,
      finishing: false,
      lastActivityAt: 2000,
      openTools: [],
      waitingOnUser: 0,
      compacting: false,
      stalled: null,
      unprompted: true,
    },
  },
);
push(
  results,
  "track-steer",
  appServerClientOps.trackSteerGuardNative({
    methodIsSteer: true,
    paramsValid: true,
    threadIdString: true,
    expectedTurnIdString: true,
    clientUserMessageIdString: true,
  }),
  { track: true },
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
  throw new Error(`${report.failed} misc sweep sixty-nine case(s) differ. See ${join(outDir, "report.json")}`);
}
