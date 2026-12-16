import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AgentSummary } from "@openbot/contracts/ipc";
import { legacyAgentId } from "@openbot/contracts/validation";
import {
  agentAvatarUrl,
  duplicationProfileSignature,
  isValidAgentId,
  limitedText,
  parseAgentAvatarUrl,
  requiredText,
  titleFromId,
} from "../src/backend/agent-store";

type StoredAgent = AgentSummary & { access: NonNullable<AgentSummary["access"]>; computerUse: boolean };

import {
  applicationWorkspaceNative,
  duplicateAgentNameNative,
  duplicationCommandIdNative,
  permissionRefusalCodeNative,
  rebasedFolderNative,
  stringListValidNative,
  textNative,
  unreadableProfileKindNative,
  validAgentIdNative,
} from "../src/backend/agent-store-native";

function isApplicationWorkspacePath(workspacePath: string, agentId: string): boolean {
  const native = applicationWorkspaceNative(workspacePath, agentId);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function duplicateAgentName(sourceName: string, agents: readonly StoredAgent[]): string {
  const native = duplicateAgentNameNative(
    sourceName,
    agents.map((agent) => agent.name),
  );
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-store-native-e2e");

function libraryFile(): "openbot_agent_store.dll" | "libopenbot_agent_store.dylib" | "libopenbot_agent_store.so" {
  if (process.platform === "win32") return "openbot_agent_store.dll";
  if (process.platform === "darwin") return "libopenbot_agent_store.dylib";
  return "libopenbot_agent_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Decoded = string | boolean | { readonly version: string; readonly mimeType: string } | null;
type Outcome = { readonly value: Decoded } | { readonly error: string };

function outcome(run: () => Decoded): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function summary(overrides: Partial<AgentSummary> = {}): AgentSummary {
  return {
    id: "agent-1",
    name: "Helper",
    title: "Assistant",
    description: "desc",
    notifications: true,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    threadId: "thread-1",
    workspacePath: "/home/user/OpenBot/Agents/agent-1",
    preview: "preview",
    updatedAt: "2026-01-01T00:00:00.000Z",
    avatarSeed: "agent-1",
    avatarHue: null,
    avatarUrl: null,
    ...overrides,
  };
}

function stored(name: string): StoredAgent {
  return { ...summary({ name }), access: "workspace", computerUse: true };
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

const VERSION = "123e4567-e89b-42d3-a456-426614174000";

const CASES: readonly DecodeCase[] = [
  { name: "required-text-trims", run: () => outcome(() => requiredText("  hello  ", "Name", 20)) },
  {
    name: "required-text-empty-throws",
    run: () => outcome(() => requiredText("   ", "Name", 20)),
  },
  {
    name: "required-text-too-long-throws",
    run: () => outcome(() => requiredText("abcd", "Name", 3)),
  },
  { name: "limited-text-empty-ok", run: () => outcome(() => limitedText("   ", "Name", 3)) },
  {
    name: "limited-text-too-long-throws",
    run: () => outcome(() => limitedText("abcd", "Name", 3)),
  },
  {
    name: "duplicate-name-basic",
    run: () => outcome(() => duplicateAgentName("Helper", [stored("Helper")])),
  },
  {
    name: "duplicate-name-strips-copy-suffix",
    run: () => outcome(() => duplicateAgentName("Helper copy 2", [stored("Helper"), stored("Helper copy")])),
  },
  {
    name: "duplicate-name-case-insensitive",
    run: () => outcome(() => duplicateAgentName("helper COPY", [stored("Helper"), stored("helper copy")])),
  },
  {
    name: "duplicate-name-truncates",
    run: () => outcome(() => duplicateAgentName("x".repeat(100), [stored("x".repeat(100))])),
  },
  {
    name: "signature-excludes-fields",
    run: () => outcome(() => duplicationProfileSignature(summary())),
  },
  { name: "valid-id-plain", run: () => outcome(() => isValidAgentId("agent-1")) },
  { name: "valid-id-uppercase-false", run: () => outcome(() => isValidAgentId("Agent")) },
  { name: "valid-id-leading-dash-false", run: () => outcome(() => isValidAgentId("-abc")) },
  { name: "valid-id-max-length", run: () => outcome(() => isValidAgentId("a".repeat(64))) },
  { name: "valid-id-over-length", run: () => outcome(() => isValidAgentId("a".repeat(65))) },
  { name: "valid-id-slash-false", run: () => outcome(() => isValidAgentId("a/b")) },
  {
    name: "workspace-agents-folder",
    run: () => outcome(() => isApplicationWorkspacePath("/home/u/OpenBot/Agents/agent-1", "agent-1")),
  },
  {
    name: "workspace-bots-legacy",
    run: () => outcome(() => isApplicationWorkspacePath(`/home/u/OpenBot/Bots/${legacyAgentId("agent-1")}`, "agent-1")),
  },
  {
    name: "workspace-trailing-slash-false",
    run: () => outcome(() => isApplicationWorkspacePath("/home/u/OpenBot/Agents/agent-1/", "agent-1")),
  },
  { name: "title-from-id", run: () => outcome(() => titleFromId("helper-agent-one")) },
  { name: "title-from-id-double-dash", run: () => outcome(() => titleFromId("a--b")) },
  { name: "title-from-id-uppercase", run: () => outcome(() => titleFromId("ABC-def")) },
  {
    name: "avatar-url-roundtrip",
    run: () => outcome(() => parseAgentAvatarUrl(agentAvatarUrl("agent-1", VERSION, "image/png"), "agent-1")),
  },
  {
    name: "avatar-url-special-agent",
    run: () => outcome(() => agentAvatarUrl("agent 1/x", VERSION, "image/png")),
  },
  {
    name: "avatar-parse-wrong-agent",
    run: () => outcome(() => parseAgentAvatarUrl(agentAvatarUrl("agent-2", VERSION, "image/png"), "agent-1")),
  },
  {
    name: "avatar-parse-bad-version",
    run: () => outcome(() => parseAgentAvatarUrl(agentAvatarUrl("agent-1", "not-a-uuid", "image/png"), "agent-1")),
  },
  {
    name: "avatar-parse-garbage",
    run: () => outcome(() => parseAgentAvatarUrl("not a url", "agent-1")),
  },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_AGENT_STORE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_AGENT_STORE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_AGENT_STORE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_AGENT_STORE_DISABLED;
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_AGENT_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `agent store library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  const largeText = "ñ".repeat(540_000);
  const largeResult = textNative(largeText, largeText.length, true);
  results.push({ name: "utf8-over-one-mib", pass: largeResult?.kind === "ok" && largeResult.text === largeText });

  let directPass = validAgentIdNative("agent-1") === true && validAgentIdNative("Agent") === false;
  process.env.OPENBOT_AGENT_STORE_DISABLED = "1";
  directPass = directPass && validAgentIdNative("agent-1") === undefined;
  delete process.env.OPENBOT_AGENT_STORE_DISABLED;
  results.push({ name: "direct-native-and-disabled", pass: directPass });

  const helperPass =
    permissionRefusalCodeNative("EACCES") === true &&
    permissionRefusalCodeNative("ENOENT") === false &&
    duplicationCommandIdNative("op-1") === "agent-duplication:op-1" &&
    rebasedFolderNative({
      insideByPath: false,
      insideByParts: true,
      joined: null,
      joinedParts: "/new/sub",
      folder: "/old/sub",
    }) === "/new/sub" &&
    stringListValidNative(true) === true &&
    unreadableProfileKindNative(false) === "field" &&
    unreadableProfileKindNative(true) === "id";
  results.push({ name: "store-helpers", pass: helperPass });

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
