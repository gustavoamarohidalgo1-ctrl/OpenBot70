import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { WorkflowGitHubEvent, WorkflowGraph, WorkflowNode } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import * as githubNative from "../src/backend/workflows/github-event-facts-native";
import {
  type GitHubEventFacts,
  githubFilterRefuses,
  githubObjectKey,
  githubTriggerMatches,
  githubTriggerRepositories,
  withoutStaleGitHubRepositories,
  workflowGitHubPayload,
} from "../src/backend/workflows/github-matching";
import {
  githubEventFactsNative,
  githubFilterRefusesNative,
  githubObjectKeyNative,
  githubTriggerMatchesNative,
  githubTriggerRepositoriesNative,
  withoutStaleGitHubRepositoriesNative,
  workflowGitHubPayloadNative,
} from "../src/backend/workflows/github-matching-native";

function githubEventFacts(name: string, body: unknown, bot: string | null): GitHubEventFacts | null {
  const native = githubNative.githubEventFactsNative(name, body, bot);
  if (native === null) return null;
  if (native !== undefined) {
    try {
      const parsed: GitHubEventFacts = JSON.parse(native);
      if (isDynamicRecord(parsed)) return parsed;
    } catch {}
  }
  throw new Error("Native operation is unavailable.");
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/github-matching-parity-e2e");
const CHILD_ENV = "GITHUB_MATCHING_PARITY_CHILD";
const BOT = "openbot";

function libraryFile():
  | "openbot_github_matching.dll"
  | "libopenbot_github_matching.dylib"
  | "libopenbot_github_matching.so" {
  if (process.platform === "win32") return "openbot_github_matching.dll";
  if (process.platform === "darwin") return "libopenbot_github_matching.dylib";
  return "libopenbot_github_matching.so";
}

interface FactsCase {
  readonly name: string;
  readonly event: string;
  readonly body: unknown;
  readonly bot: string | null;
}

function subject(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    number: 7,
    title: "Bug report",
    body: "hello @openbot please look",
    html_url: "https://github.com/owner/repo/issues/7",
    user: { login: "alice", type: "User" },
    state: "open",
    author_association: "OWNER",
    labels: [{ name: "Bug" }, { name: "Help Wanted" }, {}, { name: "" }],
    ...overrides,
  };
}

function pullSubject(overrides: DynamicRecord = {}): DynamicRecord {
  return subject({
    number: 12,
    title: "Add feature",
    body: "@openbot review this",
    html_url: "https://github.com/owner/repo/pull/12",
    base: { ref: "main" },
    ...overrides,
  });
}

function webhook(event: string, action: string, extra: DynamicRecord): DynamicRecord {
  return {
    repository: { full_name: "owner/repo" },
    sender: { login: "alice", type: "User" },
    action,
    [event]: extra,
  };
}

function cases(): FactsCase[] {
  const list: FactsCase[] = [
    { name: "issue-opened-mention", event: "issues", bot: BOT, body: webhook("issue", "opened", subject()) },
    {
      name: "issue-opened-no-mention",
      event: "issues",
      bot: BOT,
      body: webhook("issue", "opened", subject({ body: "just a bug" })),
    },
    {
      name: "issue-opened-email-not-mention",
      event: "issues",
      bot: BOT,
      body: webhook("issue", "opened", subject({ body: "mail me a@openbot today" })),
    },
    {
      name: "issue-opened-slash-not-mention",
      event: "issues",
      bot: BOT,
      body: webhook("issue", "opened", subject({ body: "see x/@openbot" })),
    },
    {
      name: "pr-opened-mention",
      event: "pull_request",
      bot: BOT,
      body: webhook("pull_request", "opened", pullSubject()),
    },
    {
      name: "pr-closed-merged",
      event: "pull_request",
      bot: BOT,
      body: webhook("pull_request", "closed", pullSubject({ merged: true, state: "closed" })),
    },
    {
      name: "pr-closed-unmerged",
      event: "pull_request",
      bot: BOT,
      body: webhook("pull_request", "closed", pullSubject({ merged: false, state: "closed" })),
    },
    { name: "issue-closed", event: "issues", bot: BOT, body: webhook("issue", "closed", subject({ state: "closed" })) },
    {
      name: "issue-reopened",
      event: "issues",
      bot: BOT,
      body: webhook("issue", "reopened", subject({ state: "open" })),
    },
    {
      name: "issue-labeled",
      event: "issues",
      bot: BOT,
      body: { ...webhook("issue", "labeled", subject()), label: { name: "Priority" } },
    },
    {
      name: "pr-labeled",
      event: "pull_request",
      bot: BOT,
      body: { ...webhook("pull_request", "labeled", pullSubject()), label: { name: "Priority" } },
    },
    {
      name: "issue-assigned",
      event: "issues",
      bot: BOT,
      body: { ...webhook("issue", "assigned", subject()), assignee: { login: "Bob" } },
    },
    {
      name: "pr-synchronize",
      event: "pull_request",
      bot: BOT,
      body: webhook("pull_request", "synchronize", pullSubject()),
    },
    {
      name: "pr-review-requested",
      event: "pull_request",
      bot: BOT,
      body: { ...webhook("pull_request", "review_requested", pullSubject()), requested_reviewer: { login: "Carol" } },
    },
    {
      name: "issue-comment-mention",
      event: "issue_comment",
      bot: BOT,
      body: {
        repository: { full_name: "owner/repo" },
        sender: { login: "alice", type: "User" },
        action: "created",
        issue: subject({ pull_request: { url: "https://api.github.com/x" } }),
        comment: {
          id: 99,
          body: "@openbot hi there",
          user: { login: "bob", type: "User" },
          html_url: "https://github.com/owner/repo/pull/7#issuecomment-99",
          author_association: "FIRST_TIMER",
        },
      },
    },
    {
      name: "issue-comment-not-created",
      event: "issue_comment",
      bot: BOT,
      body: {
        repository: { full_name: "owner/repo" },
        sender: { login: "alice", type: "User" },
        action: "edited",
        issue: subject(),
        comment: { id: 99, body: "hi", user: { login: "bob" } },
      },
    },
    {
      name: "pr-review-submitted",
      event: "pull_request_review",
      bot: BOT,
      body: {
        repository: { full_name: "owner/repo" },
        sender: { login: "carol", type: "User" },
        action: "submitted",
        pull_request: pullSubject(),
        review: {
          id: 5,
          body: "looks good @openbot",
          state: "APPROVED",
          user: { login: "carol", type: "User" },
          html_url: "https://github.com/owner/repo/pull/12#pullrequestreview-5",
        },
      },
    },
    {
      name: "check-suite-failed",
      event: "check_suite",
      bot: BOT,
      body: {
        repository: { full_name: "owner/repo" },
        sender: { login: "alice", type: "User" },
        action: "completed",
        check_suite: {
          conclusion: "failure",
          pull_requests: [{ number: 12, base: { ref: "main" } }],
          app: { name: "CI" },
          head_branch: "feat-x",
        },
      },
    },
    {
      name: "check-suite-success",
      event: "check_suite",
      bot: BOT,
      body: {
        repository: { full_name: "owner/repo" },
        sender: { login: "alice", type: "User" },
        action: "completed",
        check_suite: { conclusion: "success", pull_requests: [{ number: 12 }] },
      },
    },
    {
      name: "check-suite-no-pull",
      event: "check_suite",
      bot: BOT,
      body: {
        repository: { full_name: "owner/repo" },
        sender: { login: "alice", type: "User" },
        action: "completed",
        check_suite: { conclusion: "timed_out", pull_requests: [] },
      },
    },
    {
      name: "invalid-repository",
      event: "issues",
      bot: BOT,
      body: { ...webhook("issue", "opened", subject()), repository: { full_name: "bad name" } },
    },
    {
      name: "missing-sender-login",
      event: "issues",
      bot: BOT,
      body: { ...webhook("issue", "opened", subject()), sender: { type: "User" } },
    },
    {
      name: "bot-actor",
      event: "issues",
      bot: BOT,
      body: {
        ...webhook("issue", "opened", subject({ user: { login: "openbot[bot]", type: "Bot" } })),
        sender: { login: "openbot[bot]", type: "Bot" },
      },
    },
    {
      name: "long-body-truncated",
      event: "issues",
      bot: BOT,
      body: webhook("issue", "opened", subject({ body: "x".repeat(17_000) })),
    },
    {
      name: "long-title-truncated",
      event: "issues",
      bot: BOT,
      body: webhook("issue", "opened", subject({ title: "t".repeat(1_100) })),
    },
    {
      name: "huge-body-gate-fallback",
      event: "issues",
      bot: BOT,
      body: webhook("issue", "opened", subject({ body: "y".repeat(300_000) })),
    },
    { name: "bot-null", event: "issues", bot: null, body: webhook("issue", "opened", subject()) },
    {
      name: "missing-action",
      event: "issues",
      bot: BOT,
      body: { repository: { full_name: "owner/repo" }, sender: { login: "alice" }, issue: subject() },
    },
    { name: "body-string", event: "issues", bot: BOT, body: "not a record" },
    { name: "body-array", event: "issues", bot: BOT, body: [1, 2, 3] },
    { name: "body-null", event: "issues", bot: BOT, body: null },
  ];
  return list;
}

function makeNode(fields: Record<string, string>): WorkflowNode {
  return { id: "trigger", kind: "trigger", at: { x: 0, y: 0 }, fields };
}

function makeFacts(overrides: Partial<GitHubEventFacts> = {}): GitHubEventFacts {
  return {
    repository: "owner/repo",
    events: ["issue.opened"],
    item: { repository: "owner/repo", number: 7, pullRequest: false, title: "Bug report" },
    actor: "alice",
    actorIsBot: false,
    authorIsBot: false,
    causedByBot: false,
    association: "OWNER",
    labels: ["Bug"],
    label: null,
    baseBranch: null,
    objectKey: null,
    data: { action: "opened" },
    ...overrides,
  };
}

function makeGraph(nodes: WorkflowNode[]): WorkflowGraph {
  return { nodes, edges: [], strokes: [] };
}

interface GraphCase {
  readonly name: string;
  readonly graph: WorkflowGraph;
  readonly unchanged: boolean;
}

const GRAPH_CASES: readonly GraphCase[] = [
  {
    name: "stale-none-no-trigger",
    unchanged: true,
    graph: makeGraph([
      { id: "step", kind: "prompt", at: { x: 0, y: 0 }, fields: { text: "hi", repositories: "other/repo" } },
    ]),
  },
  {
    name: "stale-none-matching",
    unchanged: true,
    graph: makeGraph([
      makeNode({ trigger: "github", repository: "owner/repo", repositories: "owner/repo\nother/repo" }),
    ]),
  },
  {
    name: "stale-none-no-repositories-field",
    unchanged: true,
    graph: makeGraph([makeNode({ trigger: "github", repository: "owner/repo" })]),
  },
  {
    name: "stale-first-differs",
    unchanged: false,
    graph: makeGraph([
      makeNode({ trigger: "github", repository: "owner/repo", repositories: "other/repo\nowner/repo" }),
    ]),
  },
  {
    name: "stale-empty-repositories",
    unchanged: false,
    graph: makeGraph([makeNode({ trigger: "github", repository: "owner/repo", repositories: "" })]),
  },
  {
    name: "stale-repository-missing",
    unchanged: false,
    graph: makeGraph([makeNode({ trigger: "github", repositories: "owner/repo" })]),
  },
  {
    name: "stale-two-nodes-one",
    unchanged: false,
    graph: makeGraph([
      makeNode({ trigger: "github", repository: "owner/repo", repositories: "other/repo" }),
      { id: "step", kind: "prompt", at: { x: 300, y: 0 }, fields: { text: "hi" } },
    ]),
  },
  {
    name: "stale-none-schedule-trigger",
    unchanged: true,
    graph: makeGraph([makeNode({ trigger: "schedule", repository: "owner/repo", repositories: "other/repo" })]),
  },
];

interface NodeCase {
  readonly name: string;
  readonly node: WorkflowNode;
}

const REPOSITORY_CASES: readonly NodeCase[] = [
  {
    name: "repos-dedupe",
    node: makeNode({
      trigger: "github",
      repository: "owner/repo",
      repositories: "owner/repo\nFoo/Bar\nfoo/bar\nbad name\nOWNER/REPO",
    }),
  },
  {
    name: "repos-first-differs",
    node: makeNode({ trigger: "github", repository: "owner/repo", repositories: "other/repo\nowner/repo" }),
  },
  { name: "repos-missing-list", node: makeNode({ trigger: "github", repository: "owner/repo" }) },
  { name: "repos-invalid-first", node: makeNode({ trigger: "github", repository: "bad name" }) },
  { name: "repos-not-github", node: makeNode({ trigger: "schedule", repository: "owner/repo" }) },
  {
    name: "repos-not-trigger-kind",
    node: { id: "n", kind: "prompt", at: { x: 0, y: 0 }, fields: { trigger: "github", repository: "owner/repo" } },
  },
];

interface FilterCase {
  readonly name: string;
  readonly node: WorkflowNode;
  readonly facts: GitHubEventFacts;
}

const FILTER_CASES: readonly FilterCase[] = [
  { name: "notbot-bot-actor", node: makeNode({ filters: "notBot" }), facts: makeFacts({ actorIsBot: true }) },
  { name: "notbot-author-bot", node: makeNode({ filters: "notBot" }), facts: makeFacts({ authorIsBot: true }) },
  { name: "notbot-clean", node: makeNode({ filters: "notBot" }), facts: makeFacts() },
  { name: "firsttime-owner", node: makeNode({ filters: "firstTime" }), facts: makeFacts({ association: "OWNER" }) },
  {
    name: "firsttime-first-timer",
    node: makeNode({ filters: "firstTime" }),
    facts: makeFacts({ association: "FIRST_TIMER" }),
  },
  { name: "title-match", node: makeNode({ filters: "title", titleText: "bug" }), facts: makeFacts() },
  { name: "title-miss", node: makeNode({ filters: "title", titleText: "feature" }), facts: makeFacts() },
  {
    name: "branch-match",
    node: makeNode({ filters: "branch", event: "pr.opened", branch: "main" }),
    facts: makeFacts({ baseBranch: "main" }),
  },
  {
    name: "branch-miss",
    node: makeNode({ filters: "branch", event: "pr.opened", branch: "dev" }),
    facts: makeFacts({ baseBranch: "main" }),
  },
  {
    name: "branch-ignored-for-issue",
    node: makeNode({ filters: "branch", event: "issue.opened", branch: "dev" }),
    facts: makeFacts(),
  },
  { name: "labels-hit", node: makeNode({ labels: "bug\nhelp" }), facts: makeFacts() },
  { name: "labels-miss", node: makeNode({ labels: "other" }), facts: makeFacts() },
  {
    name: "labeled-hit",
    node: makeNode({ event: "issue.labeled", labels: "bug" }),
    facts: makeFacts({ events: ["issue.labeled"], label: "BUG" }),
  },
  {
    name: "labeled-miss-null",
    node: makeNode({ event: "issue.labeled", labels: "bug" }),
    facts: makeFacts({ events: ["issue.labeled"], label: null }),
  },
];

interface MatchCase {
  readonly name: string;
  readonly node: WorkflowNode;
  readonly facts: GitHubEventFacts;
}

const MATCH_CASES: readonly MatchCase[] = [
  {
    name: "match-basic",
    node: makeNode({ trigger: "github", repository: "owner/repo", event: "issue.opened" }),
    facts: makeFacts(),
  },
  {
    name: "match-repo-case-insensitive",
    node: makeNode({ trigger: "github", repository: "OWNER/REPO", event: "issue.opened" }),
    facts: makeFacts(),
  },
  {
    name: "match-wrong-repo",
    node: makeNode({ trigger: "github", repository: "other/repo", event: "issue.opened" }),
    facts: makeFacts(),
  },
  {
    name: "match-event-absent",
    node: makeNode({ trigger: "github", repository: "owner/repo", event: "issue.opened" }),
    facts: makeFacts({ events: ["comment"] }),
  },
  {
    name: "match-bad-event",
    node: makeNode({ trigger: "github", repository: "owner/repo", event: "bogus" }),
    facts: makeFacts({ events: ["comment"] }),
  },
];

interface PayloadCase {
  readonly name: string;
  readonly facts: GitHubEventFacts;
  readonly event: WorkflowGitHubEvent;
}

function payloadCases(): PayloadCase[] {
  const opened = githubEventFacts("issues", cases()[0]?.body, BOT);
  assert.ok(opened, "payload fixture facts");
  return [
    { name: "payload-small", facts: opened, event: "issue.opened" },
    {
      name: "payload-large-shortened",
      facts: makeFacts({
        data: {
          action: "opened",
          body: "x".repeat(70_000),
          labels: ["a".repeat(1_500), 42, true, null],
          nested: { note: "y".repeat(1_500) },
        },
      }),
      event: "issue.opened",
    },
    {
      name: "payload-astral-gate",
      facts: makeFacts({
        data: { action: "opened", body: `${"x".repeat(1_500)}${"😀".repeat(10)}` },
      }),
      event: "issue.opened",
    },
  ];
}

const OBJECT_KEYS: readonly Parameters<typeof githubObjectKey>[number][] = [
  { kind: "comment", id: 5 },
  { kind: "review", id: 6 },
  { kind: "issue", number: 7 },
  { kind: "label", name: "Bug" },
  { kind: "assignee", login: "BoB" },
  { kind: "reviewer", login: "CAROL" },
  { kind: "close" },
  { kind: "reopen" },
];

interface CaseResult {
  readonly name: string;
  readonly facts: unknown;
}

function runNativeFacts(): CaseResult[] {
  return cases().map((entry) => ({
    name: entry.name,
    facts: githubEventFactsNative(entry.event, entry.body, entry.bot),
  }));
}

interface PayloadResult {
  readonly name: string;
  readonly payload: string;
}

function runNativePayloads(): PayloadResult[] {
  return payloadCases().map((entry) => ({
    name: entry.name,
    payload: workflowGitHubPayloadNative("node-1", "delivery-1", entry.event, entry.facts, "2026-01-01T00:00:00.000Z"),
  }));
}

function runChildDisabled(): { facts: CaseResult[]; payloads: PayloadResult[] } {
  const env: NodeJS.ProcessEnv = { ...process.env, [CHILD_ENV]: "1", OPENBOT_GITHUB_MATCHING_DISABLED: "1" };
  const child = spawnSync(process.execPath, [resolve(import.meta.dirname, "github-matching-parity-e2e.ts")], {
    env,
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(child.status, 0, `disabled child failed: ${child.stderr}`);
  const lines = child.stdout.trim().split("\n").filter(Boolean);
  const last = lines.at(-1);
  assert.ok(last, "disabled child produced no output");
  const parsed = JSON.parse(last);
  assert.ok(
    isDynamicRecord(parsed) && Array.isArray(parsed.results) && Array.isArray(parsed.payloads),
    "disabled child output shape",
  );
  return { facts: parsed.results, payloads: parsed.payloads };
}

async function main(): Promise<void> {
  if (process.env[CHILD_ENV] === "1") {
    process.stdout.write(`${JSON.stringify({ results: runNativeFacts(), payloads: runNativePayloads() })}\n`);
    return;
  }
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_GITHUB_MATCHING_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `GitHub matching library not found at ${libraryPath}`);

  const names: string[] = [];
  for (const entry of cases()) {
    const expected = githubEventFacts(entry.event, entry.body, entry.bot);
    const actual = githubEventFactsNative(entry.event, entry.body, entry.bot);
    assert.deepEqual(actual, expected, `${entry.name} facts differ`);
    names.push(entry.name);
  }
  for (const change of OBJECT_KEYS) {
    assert.equal(githubObjectKeyNative(change), githubObjectKey(change), `objectKey ${change.kind} differs`);
    names.push(`objectKey:${change.kind}`);
  }
  for (const entry of REPOSITORY_CASES) {
    assert.deepEqual(
      githubTriggerRepositoriesNative(entry.node),
      githubTriggerRepositories(entry.node),
      `${entry.name} repositories differ`,
    );
    names.push(entry.name);
  }
  const dedupeCase = REPOSITORY_CASES[0];
  assert.ok(dedupeCase, "repos-dedupe fixture case");
  assert.deepEqual(githubTriggerRepositoriesNative(dedupeCase.node), ["owner/repo", "Foo/Bar"], "repos-dedupe fixture");
  for (const entry of FILTER_CASES) {
    assert.equal(
      githubFilterRefusesNative(entry.node, entry.facts),
      githubFilterRefuses(entry.node, entry.facts),
      `${entry.name} filter differs`,
    );
    names.push(entry.name);
  }
  for (const entry of MATCH_CASES) {
    assert.equal(
      githubTriggerMatchesNative(entry.node, entry.facts),
      githubTriggerMatches(entry.node, entry.facts),
      `${entry.name} match differs`,
    );
    names.push(entry.name);
  }
  for (const entry of payloadCases()) {
    const expected = workflowGitHubPayload(
      "node-1",
      "delivery-1",
      entry.event,
      entry.facts,
      "2026-01-01T00:00:00.000Z",
    );
    const actual = workflowGitHubPayloadNative(
      "node-1",
      "delivery-1",
      entry.event,
      entry.facts,
      "2026-01-01T00:00:00.000Z",
    );
    assert.equal(actual, expected, `${entry.name} payload differs`);
    names.push(entry.name);
  }

  for (const entry of GRAPH_CASES) {
    const expected = withoutStaleGitHubRepositories(entry.graph);
    const actual = withoutStaleGitHubRepositoriesNative(entry.graph);
    assert.deepEqual(actual, expected, `${entry.name} graph differs`);
    if (entry.unchanged) assert.equal(actual, entry.graph, `${entry.name} should keep graph identity`);
    else assert.notEqual(actual, entry.graph, `${entry.name} should copy graph`);
    names.push(entry.name);
  }

  const nativeResults = runNativeFacts();
  const disabledResults = runChildDisabled();
  assert.deepEqual(disabledResults.facts, nativeResults, "native and disabled facts differ");
  assert.deepEqual(disabledResults.payloads, runNativePayloads(), "native and disabled payloads differ");
  names.push("disabled-fallback");

  const report = { ok: true, libraryPath, cases: names, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, scenariosEqual: true, cases: names })}\n`);
  process.exit(0);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
