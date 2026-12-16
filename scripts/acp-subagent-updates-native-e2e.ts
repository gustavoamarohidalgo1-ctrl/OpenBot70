import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  foldAcpSubagentTool,
  foldOpenCodeChildUpdate,
  type OpenCodeLaunches,
} from "../src/backend/agent/acp-subagent-updates";
import {
  acpFirstStringNative,
  acpJoinedTextNative,
  acpJsonRecordNative,
  acpStepKindNative,
  acpTitleVerdictNative,
} from "../src/backend/agent/acp-subagent-updates-native";
import { newSubagentState } from "../src/backend/agent/subagent-updates";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-subagent-updates-native-e2e");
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

record("joined:filters-empty", acpJoinedTextNative(["one", "", "two", "  "]) === "one\ntwo\n  ", true);
record("joined:empty-list", acpJoinedTextNative([]) === "", true);
record("joined:only-empty", acpJoinedTextNative([""]) === "", true);

record(
  "jsonRecord:object",
  (() => {
    const recordValue = acpJsonRecordNative('{"a":1,"b":[2]}');
    return recordValue !== undefined && recordValue !== null && recordValue.a === 1;
  })(),
  true,
);
record(
  "jsonRecord:padded-object",
  (() => {
    const recordValue = acpJsonRecordNative('  {"a":1}  ');
    return recordValue !== undefined && recordValue !== null && recordValue.a === 1;
  })(),
  true,
);
record("jsonRecord:array-null", acpJsonRecordNative("[1,2]") === null, true);
record("jsonRecord:invalid-null", acpJsonRecordNative('{"a":') === null, true);
record("jsonRecord:plain-null", acpJsonRecordNative("plain") === null, true);
record("jsonRecord:string-null", acpJsonRecordNative('"str"') === null, true);
record(
  "jsonRecord:nested",
  (() => {
    const recordValue = acpJsonRecordNative('{"outer":{"x":true}}');
    const outer = recordValue !== undefined && recordValue !== null ? recordValue.outer : null;
    return JSON.stringify(outer) === '{"x":true}';
  })(),
  true,
);

record(
  "firstString:skips-blank-keeps-padding",
  acpFirstStringNative([null, "  ", "  padded  ", "later"]) === "  padded  ",
  true,
);
record("firstString:none", acpFirstStringNative([null, ""]) === null, true);
record("firstString:empty-list", acpFirstStringNative([]) === null, true);
record("firstString:first", acpFirstStringNative(["first", "second"]) === "first", true);

record(
  "title:exact",
  JSON.stringify(acpTitleVerdictNative(["Agent", "Task"], "Agent")) === '{"kind":"exact","value":""}',
  true,
);
record(
  "title:prefix-trimmed",
  JSON.stringify(acpTitleVerdictNative(["Agent", "Task"], "Agent:  Research  ")) ===
    '{"kind":"prefix","value":"Research"}',
  true,
);
record(
  "title:second-tool-prefix",
  JSON.stringify(acpTitleVerdictNative(["Agent", "Task"], "Task: Write code")) ===
    '{"kind":"prefix","value":"Write code"}',
  true,
);
record(
  "title:none",
  JSON.stringify(acpTitleVerdictNative(["Agent"], "Other")) === '{"kind":"none","value":null}',
  true,
);
record(
  "title:no-space-none",
  JSON.stringify(acpTitleVerdictNative(["Agent"], "Agent:Research")) === '{"kind":"none","value":null}',
  true,
);
record(
  "title:early-prefix-wins",
  JSON.stringify(acpTitleVerdictNative(["Agent", "Agent: Research"], "Agent: Research")) ===
    '{"kind":"prefix","value":"Research"}',
  true,
);

record("stepKind:read", acpStepKindNative("read") === "read", true);
record("stepKind:search", acpStepKindNative("search") === "search", true);
record("stepKind:edit", acpStepKindNative("edit") === "edit", true);
record("stepKind:delete", acpStepKindNative("delete") === "edit", true);
record("stepKind:move", acpStepKindNative("move") === "edit", true);
record("stepKind:execute", acpStepKindNative("execute") === "command", true);
record("stepKind:fetch", acpStepKindNative("fetch") === "web", true);
record("stepKind:think", acpStepKindNative("think") === "thinking", true);
record("stepKind:default-tool", acpStepKindNative("other") === "tool", true);
record("stepKind:null-tool", acpStepKindNative(null) === "tool", true);

const now = "2026-01-01T00:00:00.000Z";

{
  const state = newSubagentState();
  const start = foldAcpSubagentTool(
    state,
    "t1",
    ["Agent"],
    {
      id: "c1",
      name: "Agent: Research",
      status: undefined,
      rawInput: { description: "Research task", prompt: "Find X", subagent_type: "explorer" },
      rawOutput: null,
      content: [],
    },
    now,
  );
  record(
    "wired:start-from-title-and-input",
    start?.subagents[0]?.title === "Research" &&
      start.subagents[0]?.prompt === "Find X" &&
      start.subagents[0]?.agentType === "explorer" &&
      start.subagents[0]?.status === "running",
    true,
  );
  const done = foldAcpSubagentTool(
    state,
    "t1",
    ["Agent"],
    {
      id: "c1",
      name: "Agent: Research",
      status: "completed",
      rawInput: {},
      rawOutput: { output: "final answer" },
      content: [],
    },
    now,
  );
  record(
    "wired:completed-report-text",
    done?.subagents[0]?.status === "completed" && done.subagents[0]?.steps[0]?.text === "final answer",
    true,
  );
}

{
  const state = newSubagentState();
  record(
    "wired:background-new-null",
    foldAcpSubagentTool(
      state,
      "t1",
      ["Agent"],
      {
        id: "c9",
        name: "Agent: Bg",
        status: undefined,
        rawInput: { background: true, description: "D", prompt: "P" },
        rawOutput: null,
        content: [],
      },
      now,
    ) === null,
    true,
  );
  foldAcpSubagentTool(
    state,
    "t1",
    ["Agent"],
    {
      id: "c9",
      name: "Agent: Bg",
      status: undefined,
      rawInput: { description: "D", prompt: "P" },
      rawOutput: null,
      content: [],
    },
    now,
  );
  const dropped = foldAcpSubagentTool(
    state,
    "t1",
    ["Agent"],
    {
      id: "c9",
      name: "Agent: Bg",
      status: undefined,
      rawInput: { background: true },
      rawOutput: null,
      content: [],
    },
    now,
  );
  record("wired:background-drop", JSON.stringify(dropped?.subagents) === "[]", true);
}

{
  const state = newSubagentState();
  foldAcpSubagentTool(
    state,
    "t1",
    ["Agent"],
    {
      id: "c2",
      name: "Agent: Run",
      status: undefined,
      rawInput: { description: "Run task", prompt: "Do it" },
      rawOutput: null,
      content: [],
    },
    now,
  );
  const launches: OpenCodeLaunches = new Map();
  const changed = foldOpenCodeChildUpdate(
    state,
    launches,
    "t1",
    {
      childSessionId: "c2",
      type: "update",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "s1",
        kind: "execute",
        title: "run tests",
      },
    },
    now,
  );
  record(
    "wired:child-step-kind",
    changed?.subagents[0]?.steps[0]?.kind === "command" && changed.subagents[0]?.steps[0]?.text === "run tests",
    true,
  );
}

record("nonascii:joined-fallback", acpJoinedTextNative(["café"]) === undefined, false);
record("nonascii:first-string-fallback", acpFirstStringNative(["café"]) === undefined, false);
record("nonascii:json-record-fallback", acpJsonRecordNative('{"a":"café"}') === undefined, false);
record(
  "nonascii:wired-content-text",
  (() => {
    const state = newSubagentState();
    foldAcpSubagentTool(
      state,
      "t1",
      ["Agent"],
      {
        id: "c3",
        name: "Agent: Café",
        status: undefined,
        rawInput: { description: "D", prompt: "P" },
        rawOutput: null,
        content: [],
      },
      now,
    );
    const done = foldAcpSubagentTool(
      state,
      "t1",
      ["Agent"],
      {
        id: "c3",
        name: "Agent: Café",
        status: "completed",
        rawInput: {},
        rawOutput: null,
        content: [{ content: { text: "café result" } }],
      },
      now,
    );
    return done?.subagents[0]?.steps[0]?.text === "café result";
  })(),
  false,
);

process.env.OPENBOT_ACP_SUBAGENT_UPDATES_DISABLED = "1";
record("disabled-env:facade-undefined", acpJoinedTextNative(["one"]) === undefined, false);
record(
  "disabled-env:wired-start",
  (() => {
    const state = newSubagentState();
    const start = foldAcpSubagentTool(
      state,
      "t1",
      ["Agent"],
      {
        id: "c1",
        name: "Agent: Research",
        status: undefined,
        rawInput: { description: "D", prompt: "P" },
        rawOutput: null,
        content: [],
      },
      now,
    );
    return start?.subagents[0]?.title === "Research";
  })(),
  false,
);
delete process.env.OPENBOT_ACP_SUBAGENT_UPDATES_DISABLED;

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
  throw new Error(`${report.failed} acp subagent updates case(s) differ. See ${join(outDir, "report.json")}`);
}
