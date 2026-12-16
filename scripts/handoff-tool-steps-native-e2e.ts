import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { decodeCapturedSteps, renderStep } from "../src/backend/agent/handoff-tool-steps";
import { decodeCapturedStepsNative, renderStepNative } from "../src/backend/agent/handoff-tool-steps-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "handoff-tool-steps-native-e2e");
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

interface RenderCase {
  readonly name: string;
  readonly item: DynamicRecord;
  readonly nativeExpected: boolean;
}

const renderCases: RenderCase[] = [
  {
    name: "command-basic",
    item: {
      type: "commandExecution",
      status: "completed",
      command: "ls -la",
      exitCode: 0,
      aggregatedOutput: "file1\nfile2",
    },
    nativeExpected: true,
  },
  {
    name: "command-status-fallback",
    item: { type: "commandExecution", status: "failed", command: "make test" },
    nativeExpected: true,
  },
  { name: "command-missing", item: { type: "commandExecution", status: "completed" }, nativeExpected: true },
  {
    name: "command-empty",
    item: { type: "commandExecution", status: "completed", command: "" },
    nativeExpected: true,
  },
  {
    name: "command-output-tail",
    item: { type: "commandExecution", status: "completed", command: "big", aggregatedOutput: "o".repeat(700) },
    nativeExpected: true,
  },
  {
    name: "command-output-padded",
    item: { type: "commandExecution", status: "completed", command: "pad", aggregatedOutput: "  padded output  " },
    nativeExpected: true,
  },
  {
    name: "command-long-clip",
    item: { type: "commandExecution", status: "completed", command: "c".repeat(500), exitCode: 2 },
    nativeExpected: true,
  },
  {
    name: "file-changes",
    item: {
      type: "fileChange",
      status: "completed",
      changes: [
        { path: "/a.ts", kind: { type: "add" } },
        { path: "/b.ts" },
        { kind: { type: "x" } },
        "junk",
        { path: "" },
      ],
    },
    nativeExpected: true,
  },
  { name: "file-changes-empty", item: { type: "fileChange", status: "completed", changes: [] }, nativeExpected: true },
  {
    name: "mcp-tool-server",
    item: { type: "mcpToolCall", status: "completed", server: "docs", tool: "search" },
    nativeExpected: true,
  },
  {
    name: "mcp-tool-no-server",
    item: { type: "mcpToolCall", status: "failed", tool: "fetch" },
    nativeExpected: true,
  },
  {
    name: "mcp-tool-empty-server",
    item: { type: "mcpToolCall", status: "completed", server: "", tool: "fetch" },
    nativeExpected: true,
  },
  {
    name: "dynamic-tool-namespace",
    item: { type: "dynamicToolCall", status: "completed", namespace: "ns", tool: "run" },
    nativeExpected: true,
  },
  {
    name: "dynamic-tool-no-namespace",
    item: { type: "dynamicToolCall", status: "completed", tool: "run" },
    nativeExpected: true,
  },
  {
    name: "tool-call-long-name",
    item: { type: "toolCall", status: "completed", name: "n".repeat(1200) },
    nativeExpected: true,
  },
  { name: "web-search", item: { type: "webSearch", query: "rust macros" }, nativeExpected: true },
  {
    name: "agent-note",
    item: { type: "agentMessage", id: "msg-1", phase: "commentary", text: "  Working on it  " },
    nativeExpected: true,
  },
  {
    name: "agent-final-phase",
    item: { type: "agentMessage", id: "msg-1", phase: "final", text: "Done" },
    nativeExpected: true,
  },
  {
    name: "agent-reasoning-id",
    item: { type: "agentMessage", id: "turn-1:reasoning", phase: "commentary", text: "thinking" },
    nativeExpected: true,
  },
  {
    name: "agent-thought-id",
    item: { type: "agentMessage", id: "turn-1:thought", phase: "commentary", text: "thinking" },
    nativeExpected: true,
  },
  {
    name: "agent-thought-numbered-id",
    item: { type: "agentMessage", id: "turn-1:thought:12", phase: "commentary", text: "thinking" },
    nativeExpected: true,
  },
  {
    name: "agent-thought-suffix-kept",
    item: { type: "agentMessage", id: "turn-1:thought:12x", phase: "commentary", text: "kept note" },
    nativeExpected: true,
  },
  { name: "unknown-type", item: { type: "somethingElse", status: "completed" }, nativeExpected: true },
  { name: "missing-type", item: { status: "completed" }, nativeExpected: true },
  {
    name: "nonascii-fallback",
    item: { type: "commandExecution", status: "completed", command: "echo café" },
    nativeExpected: false,
  },
];

for (const entry of renderCases) {
  process.env.OPENBOT_HANDOFF_STEPS_DISABLED = "1";
  const expected = renderStep(entry.item);
  delete process.env.OPENBOT_HANDOFF_STEPS_DISABLED;
  const native = renderStepNative(entry.item);
  record(
    `render:${entry.name}`,
    renderStep(entry.item) === expected && (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

interface DecodeCase {
  readonly name: string;
  readonly text: string;
  readonly nativeExpected: boolean;
}

const decodeCases: DecodeCase[] = [
  { name: "valid-entries", text: '{"t1":"steps one","t2":"steps two"}', nativeExpected: true },
  { name: "filtered-entries", text: '{"t1":"ok","n":42,"b":true,"z":null,"arr":[],"o":{}}', nativeExpected: true },
  { name: "empty-object", text: "{}", nativeExpected: true },
  { name: "array-top", text: "[1,2]", nativeExpected: true },
  { name: "number-top", text: "5", nativeExpected: true },
  { name: "string-top", text: '"text"', nativeExpected: true },
  { name: "null-top", text: "null", nativeExpected: true },
  { name: "invalid-json", text: "{no-json", nativeExpected: false },
  { name: "nonascii-values", text: '{"t1":"café steps"}', nativeExpected: false },
];

function decodeOutcome(run: () => Map<string, string>): {
  ok: boolean;
  entries?: Array<[string, string]>;
  error?: string;
} {
  try {
    return { ok: true, entries: [...run().entries()] };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? `${error.name}:${error.message}` : "unknown" };
  }
}

for (const entry of decodeCases) {
  process.env.OPENBOT_HANDOFF_STEPS_DISABLED = "1";
  const expected = decodeOutcome(() => decodeCapturedSteps(entry.text));
  delete process.env.OPENBOT_HANDOFF_STEPS_DISABLED;
  let nativeUsed = false;
  let nativeOutcome: ReturnType<typeof decodeOutcome> | undefined;
  try {
    const nativeMap = decodeCapturedStepsNative(entry.text);
    nativeUsed = nativeMap !== undefined;
    nativeOutcome = nativeMap === undefined ? undefined : { ok: true, entries: [...nativeMap.entries()] };
  } catch (error) {
    nativeUsed = true;
    nativeOutcome = { ok: false, error: error instanceof Error ? `${error.name}:${error.message}` : "unknown" };
  }
  const wired = decodeOutcome(() => decodeCapturedSteps(entry.text));
  const nativeOk = entry.nativeExpected
    ? nativeUsed && same(nativeOutcome, expected)
    : entry.name === "invalid-json"
      ? !nativeUsed && wired.ok === false
      : !nativeUsed;
  record(`decode:${entry.name}`, same(wired, expected) && nativeOk, nativeUsed);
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
  throw new Error(`${report.failed} handoff steps case(s) differ. See ${join(outDir, "report.json")}`);
}
