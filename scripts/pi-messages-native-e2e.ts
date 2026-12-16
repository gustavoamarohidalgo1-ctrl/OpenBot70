import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { piMessageItems, piShellCommand, piText } from "../src/backend/pi-messages";
import { piMessageItemsNative, piShellCommandNative, piTextNative } from "../src/backend/pi-messages-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "pi-messages-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

interface TextCase {
  readonly name: string;
  readonly content: unknown;
  readonly nativeExpected: boolean;
}

const textCases: TextCase[] = [
  { name: "string-content", content: "hello", nativeExpected: true },
  {
    name: "text-blocks",
    content: [
      { type: "text", text: "one" },
      { type: "image", text: "skip" },
      { type: "text", text: "two" },
      "junk",
      { type: "text", text: 5 },
    ],
    nativeExpected: true,
  },
  { name: "empty-array", content: [], nativeExpected: true },
  { name: "number-content", content: 42, nativeExpected: true },
  { name: "null-content", content: null, nativeExpected: true },
  { name: "object-content", content: { type: "text", text: "x" }, nativeExpected: true },
  { name: "nonascii-fallback", content: "café", nativeExpected: false },
];

for (const entry of textCases) {
  process.env.OPENBOT_PI_MESSAGES_DISABLED = "1";
  const expected = piText(entry.content);
  delete process.env.OPENBOT_PI_MESSAGES_DISABLED;
  const native = piTextNative(entry.content);
  record(
    `text:${entry.name}`,
    piText(entry.content) === expected && (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

interface ShellCase {
  readonly name: string;
  readonly tool: string | null;
  readonly args: unknown;
  readonly nativeExpected: boolean;
}

const shellCases: ShellCase[] = [
  { name: "bash-command", tool: "bash", args: { command: "ls -la" }, nativeExpected: true },
  { name: "powershell-command", tool: "powershell", args: { command: "Get-ChildItem" }, nativeExpected: true },
  { name: "other-tool", tool: "read", args: { command: "ls" }, nativeExpected: true },
  { name: "null-tool", tool: null, args: { command: "ls" }, nativeExpected: true },
  { name: "missing-command", tool: "bash", args: {}, nativeExpected: true },
  { name: "empty-command", tool: "bash", args: { command: "" }, nativeExpected: true },
  {
    name: "long-command-sliced",
    tool: "bash",
    args: { command: "c".repeat(INPUT_LIMITS.messageText + 100) },
    nativeExpected: true,
  },
  { name: "nonascii-fallback", tool: "bash", args: { command: "echo café" }, nativeExpected: false },
];

for (const entry of shellCases) {
  process.env.OPENBOT_PI_MESSAGES_DISABLED = "1";
  const expected = piShellCommand(entry.tool, entry.args);
  delete process.env.OPENBOT_PI_MESSAGES_DISABLED;
  const native = piShellCommandNative(entry.tool, entry.args);
  record(
    `shell:${entry.name}`,
    same(piShellCommand(entry.tool, entry.args), expected) &&
      (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

interface ItemsCase {
  readonly name: string;
  readonly message: unknown;
  readonly nativeExpected: boolean;
}

const itemsCases: ItemsCase[] = [
  {
    name: "user-plain",
    message: { role: "user", content: "hello there" },
    nativeExpected: true,
  },
  {
    name: "user-turn-context-stripped",
    message: { role: "user", content: "<openbot_turn_style>\nstyle\n</openbot_turn_style>\nreal question" },
    nativeExpected: true,
  },
  {
    name: "tool-result-ok",
    message: {
      role: "toolResult",
      toolCallId: "call-1",
      toolName: "read",
      content: [{ type: "text", text: "file body" }],
    },
    nativeExpected: true,
  },
  {
    name: "tool-result-error",
    message: { role: "toolResult", toolName: "bash", isError: true, content: "boom" },
    nativeExpected: true,
  },
  {
    name: "assistant-final-text",
    message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "answer" }] },
    nativeExpected: true,
  },
  {
    name: "assistant-tooluse-commentary",
    message: {
      role: "assistant",
      stopReason: "toolUse",
      content: [
        { type: "text", text: "checking" },
        { type: "thinking", thinking: "hmm" },
      ],
    },
    nativeExpected: true,
  },
  {
    name: "assistant-tool-call-block",
    message: {
      role: "assistant",
      content: [
        { type: "toolCall", id: "tc1", name: "bash", arguments: { command: "ls -la" } },
        { type: "toolCall", name: "read", arguments: { path: "/x" } },
        "junk",
        { type: "thinking", thinking: 5 },
      ],
    },
    nativeExpected: true,
  },
  { name: "unknown-role", message: { role: "system", content: "x" }, nativeExpected: true },
  { name: "null-message", message: null, nativeExpected: true },
  { name: "missing-role", message: { content: "x" }, nativeExpected: true },
  {
    name: "nonascii-fallback",
    message: { role: "user", content: "café question" },
    nativeExpected: false,
  },
];

for (const entry of itemsCases) {
  process.env.OPENBOT_PI_MESSAGES_DISABLED = "1";
  const expected = piMessageItems(entry.message, "msg-1");
  delete process.env.OPENBOT_PI_MESSAGES_DISABLED;
  const native = piMessageItemsNative(entry.message, "msg-1");
  record(
    `items:${entry.name}`,
    same(piMessageItems(entry.message, "msg-1"), expected) &&
      (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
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
  throw new Error(`${report.failed} pi message case(s) differ. See ${join(outDir, "report.json")}`);
}
