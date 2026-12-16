import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkflowGraph, WorkflowNode } from "@openbot/contracts/ipc";
import { nativeDocument, requireTruthyNative } from "../src/backend/native-request";
import {
  githubEventFactsNative,
  githubFilterRefusesNative,
  githubTriggerMatchesNative,
  withoutStaleGitHubRepositoriesNative,
} from "../src/backend/workflows/github-event-facts-native";
import {
  type GitHubEventFacts,
  githubFilterRefuses,
  githubTriggerMatches,
  withoutStaleGitHubRepositories,
} from "../src/backend/workflows/github-matching";

function githubEventFacts(name: string, body: unknown, bot: string | null): GitHubEventFacts {
  const result = githubEventFactsNative(name, body, bot);
  return requireTruthyNative(nativeDocument<GitHubEventFacts>("object", result));
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "github-filter-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function nodeWith(fields: WorkflowNode["fields"], kind: WorkflowNode["kind"] = "trigger"): WorkflowNode {
  return { id: "node-1", kind, at: { x: 0, y: 0 }, fields };
}

const facts = githubEventFacts(
  "issues",
  {
    repository: { full_name: "acme/widgets" },
    sender: { login: "ada", type: "User" },
    action: "labeled",
    issue: {
      number: 3,
      title: "Crash on save",
      body: "it broke",
      html_url: "https://github.com/acme/widgets/issues/3",
      state: "open",
      author_association: "OWNER",
      labels: [{ name: "Bug" }],
      user: { login: "ada", type: "User" },
    },
    label: { name: "Bug" },
  },
  null,
);

const results: CaseResult[] = [];
function push(name: string, native: unknown, result: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected) && same(result, expected),
    nativeUsed: native !== undefined,
  });
}

{
  const notBotNode = nodeWith({ event: "issue.labeled", filters: "notBot", labels: "bug" });
  push(
    "filter-notbot",
    githubFilterRefusesNative(notBotNode.fields, facts),
    githubFilterRefuses(notBotNode, facts),
    false,
  );
  const firstTimeNode = nodeWith({ event: "issue.labeled", filters: "firstTime" });
  push(
    "filter-firsttime",
    githubFilterRefusesNative(firstTimeNode.fields, facts),
    githubFilterRefuses(firstTimeNode, facts),
    true,
  );
  const titleNode = nodeWith({ event: "issue.labeled", filters: "title", titleText: "missing words" });
  push("filter-title", githubFilterRefusesNative(titleNode.fields, facts), githubFilterRefuses(titleNode, facts), true);
  const matchNode = nodeWith({
    trigger: "github",
    event: "issue.labeled",
    repository: "acme/widgets",
    repositories: "acme/widgets",
  });
  push("trigger-match", githubTriggerMatchesNative(matchNode, facts), githubTriggerMatches(matchNode, facts), true);
  const missNode = nodeWith({
    trigger: "github",
    event: "pr.opened",
    repository: "acme/widgets",
    repositories: "acme/widgets",
  });
  push("trigger-miss", githubTriggerMatchesNative(missNode, facts), githubTriggerMatches(missNode, facts), false);
}

const graph: WorkflowGraph = {
  nodes: [
    {
      id: "n1",
      kind: "trigger",
      at: { x: 0, y: 0 },
      fields: { trigger: "github", repository: "acme/widgets", repositories: "other/repo\nacme/widgets" },
    },
    {
      id: "n2",
      kind: "trigger",
      at: { x: 10, y: 0 },
      fields: { trigger: "github", repository: "acme/widgets", repositories: "acme/widgets" },
    },
    { id: "n3", kind: "agent", at: { x: 20, y: 0 }, fields: { agentId: "a1" } },
  ],
  edges: [],
  strokes: [],
};
const nativeGraphText = withoutStaleGitHubRepositoriesNative(graph);
push(
  "without-stale",
  nativeGraphText === undefined ? undefined : JSON.parse(nativeGraphText),
  withoutStaleGitHubRepositories(graph),
  {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.id === "n1" ? { ...node, fields: { trigger: "github", repository: "acme/widgets" } } : node,
    ),
  },
);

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
  throw new Error(`${report.failed} github filter case(s) differ. See ${join(outDir, "report.json")}`);
}
