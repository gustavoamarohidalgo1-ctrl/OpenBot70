import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { isString } from "@openbot/contracts/runtime-values";
import { operations as channelAgentToolsOps, createdLeadNative } from "../src/backend/agent/channel-agent-tools-native";
import type { NativeRecord } from "../src/backend/native-request";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("agent/channel-agent-tools");

import type { LeadPick } from "../src/backend/agent/channel-agent-tools-native";

function leadResult(result: DynamicRecord | undefined): LeadPick | undefined {
  if (!result || !("lead" in result) || typeof result.valid !== "boolean") return undefined;
  if (result.lead !== null && !isString(result.lead)) return undefined;
  return { lead: result.lead, valid: result.valid };
}

function leadAfterUpdateNative(fields: NativeRecord<"LeadAfterUpdateInput">): LeadPick | undefined {
  return leadResult(
    callNative({
      op: "leadAfterUpdate",
      hasExplicit: fields.hasExplicit,
      explicitLead: fields.explicitLead,
      storedLead: fields.storedLead,
      removed: [...fields.removed],
      members: [...fields.members],
    }),
  );
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/channel-agent-tools-native-e2e");

function libraryFile():
  | "openbot_channel_agent_tools.dll"
  | "libopenbot_channel_agent_tools.dylib"
  | "libopenbot_channel_agent_tools.so" {
  if (process.platform === "win32") return "openbot_channel_agent_tools.dll";
  if (process.platform === "darwin") return "libopenbot_channel_agent_tools.dylib";
  return "libopenbot_channel_agent_tools.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function check(name: string, run: () => void): void {
  let pass = true;
  try {
    run();
  } catch {
    pass = false;
  }
  results.push({ name, pass });
}

function expectedChannelId(key: string): string {
  const hex = createHash("sha256").update(`create_channel:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function directChecks(): void {
  check("channel-id", () => {
    assert.strictEqual(channelAgentToolsOps.createdChannelIdNative("key-1"), expectedChannelId("key-1"));
  });
  check("leads", () => {
    assert.deepStrictEqual(createdLeadNative({ members: ["a1", "a2"], explicitLead: null }), {
      lead: "a1",
      valid: true,
    });
    assert.deepStrictEqual(createdLeadNative({ members: ["a1"], explicitLead: "a9" }), {
      lead: "a9",
      valid: false,
    });
    assert.deepStrictEqual(createdLeadNative({ members: [], explicitLead: null }), {
      lead: null,
      valid: true,
    });
    assert.deepStrictEqual(
      leadAfterUpdateNative({
        hasExplicit: false,
        explicitLead: null,
        storedLead: "a1",
        removed: ["a1"],
        members: ["a2"],
      }),
      { lead: null, valid: true },
    );
  });
  check("members", () => {
    assert.deepStrictEqual(
      channelAgentToolsOps.updatedMembersNative({
        storedMembers: ["a1", "a2", "a3"],
        removed: ["a2"],
        added: ["a4", "a1", "a2"],
      }),
      { members: ["a1", "a3", "a4"], added: ["a4"] },
    );
    assert.strictEqual(channelAgentToolsOps.memberCountExceededNative(6, 5), true);
    assert.strictEqual(channelAgentToolsOps.memberCountExceededNative(5, 5), false);
  });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_CHANNEL_AGENT_TOOLS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `channel agent tools library not found at ${libraryPath}`);

  directChecks();

  process.env.OPENBOT_CHANNEL_AGENT_TOOLS_DISABLED = "1";
  const disabledUndefined =
    channelAgentToolsOps.createdChannelIdNative("k") === undefined &&
    createdLeadNative({ members: [], explicitLead: null }) === undefined &&
    channelAgentToolsOps.updatedMembersNative({ storedMembers: [], removed: [], added: [] }) === undefined &&
    leadAfterUpdateNative({
      hasExplicit: false,
      explicitLead: null,
      storedLead: null,
      removed: [],
      members: [],
    }) === undefined &&
    channelAgentToolsOps.memberCountExceededNative(1, 1) === undefined;
  delete process.env.OPENBOT_CHANNEL_AGENT_TOOLS_DISABLED;
  results.push({ name: "direct-disabled-undefined", pass: disabledUndefined });

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
