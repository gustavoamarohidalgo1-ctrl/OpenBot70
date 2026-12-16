import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stepLabel } from "../src/backend/agent/step-labels";
import { stepLabelNative } from "../src/backend/agent/step-labels-native";
import type { ThreadItem } from "../src/backend/protocol";

const outDir = join(import.meta.dir, "..", ".openbot-build", "step-labels-native-e2e");
mkdirSync(outDir, { recursive: true });

function item(overrides: Partial<ThreadItem> = {}): ThreadItem {
  return { type: "toolCall", ...overrides };
}

interface LabelCase {
  readonly name: string;
  readonly item: ThreadItem;
  readonly nativeExpected: boolean;
}

const cases: LabelCase[] = [
  { name: "websearch-type", item: item({ type: "websearch", query: "cats and dogs" }), nativeExpected: true },
  { name: "websearch-name", item: item({ name: "websearch", query: "dogs" }), nativeExpected: true },
  { name: "pattern-grep", item: item({ name: "grep", pattern: "TODO fixme" }), nativeExpected: true },
  {
    name: "bridged-web-search",
    item: item({ name: "tool_call", arguments: { name: "openbot__web_search", arguments: { query: "news today" } } }),
    nativeExpected: true,
  },
  { name: "url-fetch", item: item({ url: "https://Example.COM:8443/path?q=1" }), nativeExpected: true },
  { name: "url-quoted", item: item({ url: '"https://example.com/a"' }), nativeExpected: true },
  { name: "read-path", item: item({ name: "read", path: "/home/user/docs/report.txt" }), nativeExpected: true },
  {
    name: "codex-read",
    item: item({ type: "commandExecution", commandActions: [{ type: "read", path: "/repo/src/main.ts" }] }),
    nativeExpected: true,
  },
  {
    name: "codex-list",
    item: item({ type: "commandExecution", commandActions: [{ type: "listFiles", path: "/repo/src" }] }),
    nativeExpected: true,
  },
  {
    name: "codex-list-nopath",
    item: item({ type: "commandExecution", commandActions: [{ type: "listFiles" }] }),
    nativeExpected: true,
  },
  {
    name: "codex-search",
    item: item({ type: "commandExecution", commandActions: [{ type: "search", query: "needle" }] }),
    nativeExpected: true,
  },
  {
    name: "codex-unknown-continue",
    item: item({
      type: "commandExecution",
      name: "grep",
      query: "needle",
      commandActions: [{ type: "unknownAction" }],
    }),
    nativeExpected: true,
  },
  { name: "shell-ls", item: item({ command: "ls -la /tmp" }), nativeExpected: true },
  { name: "shell-cat", item: item({ command: "cat notes/todo.txt" }), nativeExpected: true },
  { name: "shell-git-status", item: item({ command: "git status --short" }), nativeExpected: true },
  { name: "shell-git-other", item: item({ command: "git frobnicate" }), nativeExpected: true },
  { name: "shell-curl", item: item({ command: "curl https://example.com/data" }), nativeExpected: true },
  { name: "shell-curl-nohost", item: item({ command: "curl -o out.bin" }), nativeExpected: true },
  { name: "shell-du", item: item({ command: "du -sh /data" }), nativeExpected: true },
  { name: "shell-make", item: item({ command: "make build" }), nativeExpected: true },
  { name: "shell-wrapper", item: item({ command: "bash -lc 'npm test'" }), nativeExpected: true },
  { name: "shell-prefix-env", item: item({ command: "FOO=1 sudo npm test" }), nativeExpected: true },
  { name: "shell-setup-skip", item: item({ command: "cd /tmp && npm test" }), nativeExpected: true },
  { name: "shell-pipe", item: item({ command: "cat log.txt | grep error" }), nativeExpected: true },
  { name: "shell-find", item: item({ command: "find . -name x" }), nativeExpected: true },
  { name: "shell-dollar-skip", item: item({ command: "$FOO=1 && npm test" }), nativeExpected: true },
  {
    name: "toolkind-execute-array",
    item: item({ toolKind: "execute", arguments: { command: ["git", "status"] } }),
    nativeExpected: true,
  },
  { name: "curl-underscore-host", item: item({ command: "curl https://foo_bar.example.com/x" }), nativeExpected: true },
  { name: "empty", item: item(), nativeExpected: true },
  { name: "fallback-nonascii", item: item({ type: "websearch", query: "café cats" }), nativeExpected: false },
  { name: "fallback-backslash", item: item({ command: "cd C:\\tmp && npm test" }), nativeExpected: false },
  { name: "shell-midword-quote", item: item({ command: 'echo ab"cd ef"gh' }), nativeExpected: false },
];

const results: Array<{ name: string; pass: boolean; nativeUsed: boolean }> = [];
for (const entry of cases) {
  const native = stepLabelNative(entry.item);
  const wired = (() => {
    try {
      return stepLabel(entry.item);
    } catch {
      return undefined;
    }
  })();
  const pass = wired === native && (entry.nativeExpected ? native !== undefined : native === undefined);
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
  throw new Error(`${report.failed} step label case(s) differ. See ${join(outDir, "report.json")}`);
}
