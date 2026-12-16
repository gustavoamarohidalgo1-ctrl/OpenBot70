import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shellReadPaths, shellWorkFolders, ThreadFileHistory } from "../src/backend/agent/thread-file-history";
import * as threadNative from "../src/backend/agent/thread-file-history-native";
import {
  shellReadPathsNative,
  shellWorkFoldersNative,
  threadEntriesNative,
} from "../src/backend/agent/thread-file-history-native";

function appendPathsNative(
  list: readonly string[],
  paths: unknown,
  limit: number,
): { paths: string[]; recorded: boolean } | undefined {
  if (process.platform === "win32") return undefined;
  if (!Array.isArray(paths)) return undefined;
  if (!Number.isInteger(limit) || limit < 0) return undefined;
  return threadNative.callNative.api.appendPaths(
    [...list],
    paths.map((path) => (typeof path === "string" ? path : null)),
    limit,
  );
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "thread-file-history-native-e2e");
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

function checkPaths(
  name: string,
  expected: string[],
  native: string[] | undefined,
  wired: string[],
  nativeExpected: boolean,
): void {
  record(
    name,
    same(wired, expected) && (nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

function bash(command: string) {
  return { type: "toolCall", name: "Bash", status: "completed", command };
}

const readCases: Array<{ name: string; item: unknown; nativeExpected: boolean }> = [
  {
    name: "bash-quoted-home-glob",
    item: bash('cat /work/a.txt "/work/b c.txt" ~/d.txt /work/*.log relative.txt'),
    nativeExpected: true,
  },
  {
    name: "bash-home-forms",
    item: bash(`head $HOME/x.txt \${HOME}/y.txt ~ ~/z.txt`),
    nativeExpected: true,
  },
  {
    name: "bash-escapes",
    item: bash('cat /work/a\\ b.txt "/work/c\\"d.txt"'),
    nativeExpected: true,
  },
  {
    name: "bash-sed-in-place-skipped",
    item: bash("sed -i s/a/b/ /work/a.txt"),
    nativeExpected: true,
  },
  {
    name: "bash-multiple-read-commands",
    item: bash("cat /work/a.txt && head /work/b.txt; tail /work/c.txt"),
    nativeExpected: true,
  },
  {
    name: "bash-remote",
    item: bash("ssh host cat /work/a.txt"),
    nativeExpected: false,
  },
  {
    name: "bash-nonascii",
    item: bash("cat /work/café.txt"),
    nativeExpected: false,
  },
  {
    name: "bash-not-completed",
    item: { type: "toolCall", name: "Bash", status: "failed", command: "cat /work/a.txt" },
    nativeExpected: false,
  },
  {
    name: "other-tool",
    item: { type: "toolCall", name: "Read", status: "completed", command: "cat /work/a.txt" },
    nativeExpected: false,
  },
  {
    name: "null-item",
    item: null,
    nativeExpected: false,
  },
  {
    name: "actions-read-join",
    item: {
      type: "commandExecution",
      status: "completed",
      cwd: "/work/proj",
      commandActions: [
        { type: "read", path: "src/a.txt" },
        { type: "write", path: "/work/b.txt" },
        { type: "read", path: "~/c.txt" },
        { type: "read", path: "./d.txt" },
        { type: "read", path: "../e.txt" },
        { type: "read" },
        null,
        "junk",
      ],
    },
    nativeExpected: true,
  },
  {
    name: "actions-read-no-cwd",
    item: {
      type: "commandExecution",
      status: "completed",
      commandActions: [{ type: "read", path: "rel/a.txt" }],
    },
    nativeExpected: true,
  },
];

for (const entry of readCases) {
  process.env.OPENBOT_THREAD_FILES_DISABLED = "1";
  const expected = shellReadPaths(entry.item);
  delete process.env.OPENBOT_THREAD_FILES_DISABLED;
  checkPaths(
    `read:${entry.name}`,
    expected,
    shellReadPathsNative(entry.item),
    shellReadPaths(entry.item),
    entry.nativeExpected,
  );
}

const folderCases: Array<{ name: string; item: unknown; nativeExpected: boolean }> = [
  {
    name: "bash-folders-mixed",
    item: bash("cd /work/proj && ls src -la /work/other; grep foo /work/searchdir | cat /work/x"),
    nativeExpected: true,
  },
  {
    name: "bash-folders-home-glob",
    item: bash("cd ~/proj && find /work/a[1] -name x"),
    nativeExpected: true,
  },
  {
    name: "bash-folder-command-names",
    item: bash("pushd /work/a; Set-Location /work/b; Get-ChildItem /work/c"),
    nativeExpected: true,
  },
  {
    name: "bash-folders-empty-operands",
    item: bash("ls && cd"),
    nativeExpected: true,
  },
  {
    name: "bash-remote-folders",
    item: bash("ssh host ls /work"),
    nativeExpected: false,
  },
  {
    name: "bash-nonascii-folders",
    item: bash("cd /work/café"),
    nativeExpected: false,
  },
  {
    name: "actions-folders-join",
    item: {
      type: "commandExecution",
      status: "completed",
      cwd: "/work/proj",
      commandActions: [
        { type: "listFiles", path: "sub" },
        { type: "search", path: "/abs/dir" },
        { type: "read", path: "/skip.txt" },
      ],
    },
    nativeExpected: true,
  },
  {
    name: "actions-folders-relative-cwd",
    item: {
      type: "commandExecution",
      status: "completed",
      cwd: "relproj",
      commandActions: [{ type: "listFiles", path: "sub" }],
    },
    nativeExpected: true,
  },
  {
    name: "actions-folders-no-cwd",
    item: {
      type: "commandExecution",
      status: "completed",
      commandActions: [{ type: "search", path: "/abs/dir" }],
    },
    nativeExpected: true,
  },
];

for (const entry of folderCases) {
  process.env.OPENBOT_THREAD_FILES_DISABLED = "1";
  const expected = shellWorkFolders(entry.item);
  delete process.env.OPENBOT_THREAD_FILES_DISABLED;
  checkPaths(
    `folders:${entry.name}`,
    expected,
    shellWorkFoldersNative(entry.item),
    shellWorkFolders(entry.item),
    entry.nativeExpected,
  );
}

function runScenario(): Record<string, string[]> {
  const history = new ThreadFileHistory();
  history.record("agent1", "t1", ["/a.txt", "/b.txt", "/c.txt"], ["/d1", "/d2"]);
  history.record("agent1", "t2", ["/e.txt"], ["/d3"]);
  history.record("agent2", "t9", ["/other.txt"], ["/od"]);
  history.record("agent1", "t1", ["/b.txt"], []);
  history.record("agent1", "t3", ["relative.txt", 42, null, "/f.txt"], "notarray");
  return {
    t1Paths: [...history.paths("agent1", "t1")],
    allPaths: [...history.paths("agent1", null)],
    t2Folders: [...history.folders("agent1", "t2")],
    otherAgent: [...history.paths("agent2", "t1")],
    t3Paths: [...history.paths("agent1", "t3")],
    missingThread: [...history.paths("agent1", "nope")],
  };
}

process.env.OPENBOT_THREAD_FILES_DISABLED = "1";
const expectedScenario = runScenario();
delete process.env.OPENBOT_THREAD_FILES_DISABLED;
const nativeScenario = runScenario();
record("class:scenario", same(nativeScenario, expectedScenario), true);
record(
  "class:t1-order",
  same(nativeScenario.t1Paths, ["/e.txt", "/f.txt", "/a.txt", "/c.txt", "/b.txt"]) &&
    same(nativeScenario.t2Folders, ["/d1", "/d2", "/d3"]) &&
    same(nativeScenario.otherAgent, ["/other.txt"]),
  true,
);

function runLimits(): Record<string, string[]> {
  const history = new ThreadFileHistory();
  const manyFolders: string[] = [];
  for (let index = 0; index < 55; index += 1) manyFolders.push(`/fold${index}`);
  const manyPaths: string[] = [];
  for (let index = 0; index < 205; index += 1) manyPaths.push(`/file${index}.txt`);
  history.record("agent1", "t1", manyPaths, manyFolders);
  history.record("agent1", "t1", ["/file204.txt", "/new.txt"], ["/fold54"]);
  return {
    paths: [...history.paths("agent1", "t1")],
    folders: [...history.folders("agent1", "t1")],
  };
}

process.env.OPENBOT_THREAD_FILES_DISABLED = "1";
const expectedLimits = runLimits();
delete process.env.OPENBOT_THREAD_FILES_DISABLED;
const nativeLimits = runLimits();
record(
  "class:limits",
  same(nativeLimits, expectedLimits) &&
    nativeLimits.paths?.length === 200 &&
    nativeLimits.paths?.[0] === "/file6.txt" &&
    nativeLimits.paths?.at(-1) === "/new.txt" &&
    nativeLimits.folders?.length === 50 &&
    nativeLimits.folders?.[0] === "/fold5",
  true,
);

const appendDirect = appendPathsNative(["/a.txt"], ["/b.txt", "/a.txt", "rel.txt", 42], 200);
record(
  "append:direct",
  same(appendDirect, { paths: ["/b.txt", "/a.txt"], recorded: true }),
  appendDirect !== undefined,
);
const appendOverLimit = appendPathsNative(["/a", "/b", "/c"], ["/d"], 2);
record(
  "append:over-limit-single-shift",
  same(appendOverLimit, { paths: ["/b", "/c", "/d"], recorded: true }),
  appendOverLimit !== undefined,
);
record("append:not-array", appendPathsNative(["/a"], "nope", 200) === undefined, false);
record("append:empty-candidates", same(appendPathsNative(["/a"], [], 200), { paths: ["/a"], recorded: false }), true);

const entriesInput = [
  { id: "t1", agentId: "a1", paths: ["/1"], folders: ["/f1"] },
  { id: "t2", agentId: "a1", paths: ["/2"], folders: ["/f2"] },
  { id: "t3", agentId: "a2", paths: ["/3"], folders: ["/f3"] },
];
const entriesPreferred = threadEntriesNative(entriesInput, "a1", "t1", "paths");
record("entries:preferred-last", same(entriesPreferred, ["/2", "/1"]), entriesPreferred !== undefined);
const entriesNull = threadEntriesNative(entriesInput, "a1", null, "paths");
record("entries:null-thread", same(entriesNull, ["/1", "/2"]), entriesNull !== undefined);
const entriesOtherAgent = threadEntriesNative(entriesInput, "a1", "t3", "paths");
record("entries:other-agent-preferred", same(entriesOtherAgent, ["/1", "/2"]), entriesOtherAgent !== undefined);
const entriesFolders = threadEntriesNative(entriesInput, "a1", "t2", "folders");
record("entries:folders-kind", same(entriesFolders, ["/f1", "/f2"]), entriesFolders !== undefined);
const entriesEmptyThread = threadEntriesNative(entriesInput, "a1", "", "paths");
record("entries:empty-thread", same(entriesEmptyThread, ["/1", "/2"]), entriesEmptyThread !== undefined);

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
  throw new Error(`${report.failed} thread file history case(s) differ. See ${join(outDir, "report.json")}`);
}
