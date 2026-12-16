import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { type NativeRecord, nativeAdapter } from "../src/backend/native-request";

function channelLeadAllNative(input: NativeRecord<"ChannelLeadAllInput">): DynamicRecord | undefined {
  return callNative.api.channelLeadAll({
    hasExplicit: input.hasExplicit,
    explicitLead: input.explicitLead,
    storedLead: input.storedLead,
    removed: [...input.removed],
    memberIds: [...input.memberIds],
  });
}

const callNative = nativeAdapter("agent/channel-draft", () => resolve(import.meta.dirname, "../native/target/release"));

const channelMembersAllNative = (input: NativeRecord<"ChannelMembersAllInput">) =>
  callNative.api.channelMembersAll({
    storedIds: [...input.storedIds],
    removed: [...input.removed],
    added: [...input.added],
  });

function channelMembersDecision(
  storedIds: readonly string[],
  removed: readonly string[],
  added: readonly string[],
): { keptIds: string[]; addedIds: string[] } {
  const native = channelMembersAllNative({ storedIds, removed, added });
  if (native !== undefined) {
    const parsed: { keptIds: string[]; addedIds: string[] } = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}
function channelLeadDecision(
  hasExplicit: boolean,
  explicitLead: string | null,
  storedLead: string | null,
  removed: readonly string[],
  memberIds: readonly string[],
): { lead: string | null; valid: boolean } {
  const native = channelLeadAllNative({ hasExplicit, explicitLead, storedLead, removed, memberIds });

  if (native !== undefined) {
    const parsed: { lead: string | null; valid: boolean } = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "channel-draft-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
}

function withDisabled<T>(run: () => T): T {
  process.env.OPENBOT_CHANNEL_DRAFT_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_CHANNEL_DRAFT_DISABLED;
  }
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: Case[] = [
  {
    name: "members-basic",
    run: () => channelMembersDecision(["a1", "a2"], ["a2"], ["a3"]),
    native: () => channelMembersAllNative({ storedIds: ["a1", "a2"], removed: ["a2"], added: ["a3"] }),
  },
  {
    name: "lead-removed",
    run: () => channelLeadDecision(false, null, "a2", ["a2"], ["a1"]),
    native: () =>
      channelLeadAllNative({
        hasExplicit: false,
        explicitLead: null,
        storedLead: "a2",
        removed: ["a2"],
        memberIds: ["a1"],
      }),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = withDisabled(() => entry.run());
  const native = entry.native();
  const wired = entry.run();
  const fallback = withDisabled(() => entry.run());
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} channel-draft-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
