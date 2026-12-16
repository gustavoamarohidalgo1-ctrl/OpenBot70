import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AcpAgentPreset, DetectedAcpAgent } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { scanAcpAgents } from "../src/backend/acp-agent-scan";
import { expandScanFoldersNative, scanCommandNamesNative, scanRowsNative } from "../src/backend/acp-agent-scan-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-agent-scan-native-e2e");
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

const expandCases: Array<{ folders: string[]; home: string; expected: string[] }> = [
  {
    folders: ["~", "~/bin/tools", "/abs/path", "relative"],
    home: "/home/u",
    expected: ["/home/u", "/home/u/bin/tools", "/abs/path", "relative"],
  },
  { folders: ["~/a/../b"], home: "/home/u", expected: ["/home/u/b"] },
  { folders: ["~//x//y"], home: "/home/u/", expected: ["/home/u/x/y"] },
  { folders: ["~/./x"], home: "/home/u", expected: ["/home/u/x"] },
  { folders: ["~other"], home: "/home/u", expected: ["~other"] },
  { folders: [], home: "/home/u", expected: [] },
];

for (const entry of expandCases) {
  const native = expandScanFoldersNative(entry.folders, entry.home, false);
  record(`expand:${entry.folders.join("|")}`, same(native, entry.expected), native !== undefined);
}
record("expand:windows-fallback", expandScanFoldersNative(["~"], "/home/u", true) === undefined, false);

record(
  "names:posix",
  same(scanCommandNamesNative("codex", false), ["codex"]),
  scanCommandNamesNative("codex", false) !== undefined,
);
record(
  "names:windows",
  same(scanCommandNamesNative("codex", true), ["codex.exe", "codex.cmd"]),
  scanCommandNamesNative("codex", true) !== undefined,
);

const longCommand = "x".repeat(70_000);
const longNames = scanCommandNamesNative(longCommand, false);
record("names:large-output", same(longNames, [longCommand]), longNames !== undefined);
record("names:unicode-fallback", scanCommandNamesNative("café", false) === undefined, false);

function presetOf(id: string, extra: Partial<AcpAgentPreset> = {}): AcpAgentPreset {
  return { id, name: `Agent ${id}`, command: `cmd-${id}`, args: ["--flag"], ...extra };
}

const rowCases: Array<{
  name: string;
  presets: AcpAgentPreset[];
  found: Array<string | null>;
  taken: string[];
  expected: unknown;
}> = [
  {
    name: "basic-and-suffix",
    presets: [presetOf("my-agent"), presetOf("other")],
    found: ["/bin/a", "/bin/b"],
    taken: ["my-agent"],
    expected: [
      { id: "my-agent-2", name: "Agent my-agent", command: "/bin/a", args: ["--flag"] },
      { id: "other", name: "Agent other", command: "/bin/b", args: ["--flag"] },
    ],
  },
  {
    name: "provider-base-suffix",
    presets: [presetOf("codex")],
    found: ["/bin/codex"],
    taken: [],
    expected: [{ id: "codex-2", name: "Agent codex", command: "/bin/codex", args: ["--flag"] }],
  },
  {
    name: "duplicate-command-skipped",
    presets: [presetOf("one"), presetOf("two")],
    found: ["/bin/same", "/bin/same"],
    taken: [],
    expected: [{ id: "one", name: "Agent one", command: "/bin/same", args: ["--flag"] }],
  },
  {
    name: "missing-found-skipped",
    presets: [presetOf("one"), presetOf("two")],
    found: [null, "/bin/two"],
    taken: [],
    expected: [{ id: "two", name: "Agent two", command: "/bin/two", args: ["--flag"] }],
  },
  {
    name: "invalid-base-id",
    presets: [presetOf("Bad_Id")],
    found: ["/bin/bad"],
    taken: [],
    expected: [],
  },
  {
    name: "custom-reserved",
    presets: [presetOf("custom")],
    found: ["/bin/c"],
    taken: [],
    expected: [{ id: "custom-2", name: "Agent custom", command: "/bin/c", args: ["--flag"] }],
  },
  {
    name: "taken-suffix-chain",
    presets: [presetOf("agent-x")],
    found: ["/bin/x"],
    taken: ["agent-x", "agent-x-2", "agent-x-3"],
    expected: [{ id: "agent-x-4", name: "Agent agent-x", command: "/bin/x", args: ["--flag"] }],
  },
];

for (const entry of rowCases) {
  const native = scanRowsNative(entry.presets, entry.found, new Set(entry.taken));
  record(`rows:${entry.name}`, same(native, entry.expected), native !== undefined);
}

const exhaustedTaken = ["full-agent"];
for (let suffix = 2; suffix <= 99; suffix += 1) exhaustedTaken.push(`full-agent-${suffix}`);
const exhausted = scanRowsNative([presetOf("full-agent")], ["/bin/full"], new Set(exhaustedTaken));
record("rows:free-id-exhausted", same(exhausted, []), exhausted !== undefined);

async function wiredRun(disabled: boolean): Promise<DetectedAcpAgent[]> {
  if (disabled) process.env.OPENBOT_ACP_AGENT_SCAN_DISABLED = "1";
  else delete process.env.OPENBOT_ACP_AGENT_SCAN_DISABLED;
  const located = new Set(["/home/u/bin/codex", "cursor-lsp"]);
  return Effect.runPromise(
    scanAcpAgents({
      folders: ["~/bin"],
      takenIds: new Set(["my-agent"]),
      presets: [
        { id: "my-agent", name: "Mine", command: "codex", args: [] },
        { id: "cursor", name: "Cursor", command: "cursor-lsp", args: ["--x"] },
        { id: "ghost", name: "Ghost", command: "not-there", args: [] },
      ],
      platform: "darwin",
      home: "/home/u",
      resolve: (name, options) => {
        const folders = options?.searchPath ?? ["/usr/bin"];
        for (const folder of folders) {
          if (located.has(`${folder}/${name}`)) return Effect.succeed(`${folder}/${name}`);
        }
        return Effect.succeed(located.has(name) ? name : null);
      },
    }),
  );
}

const wiredExpected = await wiredRun(true);
const wiredActual = await wiredRun(false);
record(
  "wired:scan",
  same(wiredActual, wiredExpected) &&
    same(wiredActual, [
      { id: "my-agent-2", name: "Mine", command: "/home/u/bin/codex", args: [] },
      { id: "cursor-2", name: "Cursor", command: "cursor-lsp", args: ["--x"] },
    ]),
  true,
);

process.env.OPENBOT_ACP_AGENT_SCAN_DISABLED = "1";
const disabledExpand = expandScanFoldersNative(["~"], "/home/u", false);
const disabledRows = scanRowsNative([presetOf("one")], ["/bin/a"], new Set());
delete process.env.OPENBOT_ACP_AGENT_SCAN_DISABLED;
record("disabled:facade-fallback", disabledExpand === undefined && disabledRows === undefined, false);
const resumedNames = scanCommandNamesNative("codex", false);
record("enabled:resume", same(resumedNames, ["codex"]), resumedNames !== undefined);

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
  throw new Error(`${report.failed} acp agent scan case(s) differ. See ${join(outDir, "report.json")}`);
}
