import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type MuseItem, museThreadItem } from "../src/backend/muse-protocol";
import { museThreadItemNative } from "../src/backend/muse-protocol-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/muse-protocol-parity-e2e");

function libraryFile(): "openbot_muse_protocol.dll" | "libopenbot_muse_protocol.dylib" | "libopenbot_muse_protocol.so" {
  if (process.platform === "win32") return "openbot_muse_protocol.dll";
  if (process.platform === "darwin") return "libopenbot_muse_protocol.dylib";
  return "libopenbot_muse_protocol.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, item: MuseItem): void {
  process.env.OPENBOT_MUSE_PROTOCOL_DISABLED = "1";
  const expected = museThreadItem(item);
  delete process.env.OPENBOT_MUSE_PROTOCOL_DISABLED;
  const native = museThreadItem(item);
  process.env.OPENBOT_MUSE_PROTOCOL_DISABLED = "1";
  const fallback = museThreadItem(item);
  delete process.env.OPENBOT_MUSE_PROTOCOL_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

function item(overrides: Partial<MuseItem>): MuseItem {
  return { itemId: "item-1", kind: "agentMessage", revision: 1, status: "completed", ...overrides };
}

const CASES: readonly { readonly name: string; readonly item: MuseItem }[] = [
  { name: "agent-full", item: item({ text: "Hello" }) },
  { name: "agent-no-text", item: item({}) },
  { name: "user-plain", item: item({ kind: "userMessage", text: "Please run it" }) },
  {
    name: "user-turn-context",
    item: item({ kind: "userMessage", text: "<openbot_turn_style>\nbe brief\n</openbot_turn_style>\nHello" }),
  },
  { name: "user-no-text", item: item({ kind: "userMessage" }) },
  { name: "reasoning-multi", item: item({ kind: "reasoning", summary: ["one", "two"] }) },
  { name: "reasoning-empty", item: item({ kind: "reasoning", summary: [] }) },
  { name: "reasoning-absent", item: item({ kind: "reasoning" }) },
  {
    name: "user-shell",
    item: item({ kind: "userShell", commandText: "ls", visibleOutput: "file", exitCode: 0 }),
  },
  {
    name: "command-execution-failed",
    item: item({ kind: "commandExecution", commandText: "make", visibleOutput: "err", exitCode: 2 }),
  },
  { name: "command-no-exit", item: item({ kind: "commandExecution", commandText: "pwd" }) },
  { name: "compaction", item: item({ kind: "compaction", text: "ignored" }) },
  {
    name: "tool-default",
    item: item({ kind: "webSearch", tool: "search", args: "{}", visibleOutput: "found" }),
  },
  { name: "tool-kind-fallback", item: item({ kind: "webFetch", text: "page body" }) },
  {
    name: "tool-visible-wins",
    item: item({ kind: "webFetch", tool: "fetch", text: "text body", visibleOutput: "visible body" }),
  },
  {
    name: "tool-failure",
    item: item({ kind: "webFetch", tool: "fetch", failureReason: "boom" }),
  },
  { name: "unicode-text", item: item({ text: "café \u{1F680}" }) },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_MUSE_PROTOCOL_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `muse protocol library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry.name, entry.item);

  assert.notEqual(museThreadItemNative(item({ text: "Hello" })), undefined, "native mapping fixture");
  assert.deepEqual(museThreadItem(item({ kind: "compaction" })), {
    id: "item-1",
    status: "completed",
    type: "contextCompaction",
  });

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
