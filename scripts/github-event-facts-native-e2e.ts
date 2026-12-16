import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { githubEventFactsNative } from "../src/backend/workflows/github-event-facts-native";

import type { GitHubEventFacts } from "../src/backend/workflows/github-matching";

const outDir = join(import.meta.dir, "..", ".openbot-build", "github-event-facts-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const subject = {
  number: 42,
  title: "Bug report title",
  body: "hello @openbot please look",
  html_url: "https://github.com/acme/widgets/issues/42",
  state: "open",
  author_association: "OWNER",
  merged: true,
  labels: [{ name: "bug" }, { name: "ui" }],
  user: { login: "ada", type: "User" },
  base: { ref: "main" },
};
const base = {
  repository: { full_name: "acme/widgets" },
  sender: { login: "ada", type: "User" },
};

const issue = { repository: "acme/widgets", number: 42, pullRequest: false, title: subject.title };
const pull = { ...issue, pullRequest: true };
const issueData = {
  number: 42,
  pullRequest: false,
  title: subject.title,
  body: subject.body,
  url: subject.html_url,
  author: "ada",
  state: "open",
  labels: ["bug", "ui"],
};
const actor = { repository: "acme/widgets", actor: "ada", actorIsBot: false, causedByBot: false };
const details = { authorIsBot: false, association: "OWNER", labels: ["bug", "ui"], label: null, baseBranch: null };

const cases: {
  name: string;
  eventName: string;
  body: unknown;
  bot: string | null;
  expected: GitHubEventFacts | null;
}[] = [
  {
    name: "issue-opened-mention",
    expected: {
      ...actor,
      events: ["issue.opened", "mention"],
      item: issue,
      ...details,
      objectKey: "issue:42",
      data: { action: "opened", ...issueData },
    },
    eventName: "issues",
    body: { ...base, action: "opened", issue: subject },
    bot: "openbot",
  },
  {
    name: "pr-closed-merged",
    expected: {
      ...actor,
      events: ["pr.merged"],
      item: pull,
      ...details,
      baseBranch: "main",
      objectKey: "close",
      data: { action: "closed", ...issueData, pullRequest: true },
    },
    eventName: "pull_request",
    body: { ...base, action: "closed", pull_request: subject },
    bot: null,
  },
  {
    name: "issue-labeled",
    expected: {
      ...actor,
      events: ["issue.labeled"],
      item: issue,
      ...details,
      label: "Bug",
      objectKey: "label:bug",
      data: { action: "labeled", ...issueData, label: "Bug" },
    },
    eventName: "issues",
    body: { ...base, action: "labeled", issue: subject, label: { name: "Bug" } },
    bot: null,
  },
  {
    name: "issue-assigned",
    expected: {
      ...actor,
      events: ["assigned"],
      item: issue,
      ...details,
      objectKey: "assignee:grace",
      data: { action: "assigned", ...issueData, assignee: "Grace" },
    },
    eventName: "issues",
    body: { ...base, action: "assigned", issue: subject, assignee: { login: "Grace" } },
    bot: null,
  },
  {
    name: "comment-created",
    expected: {
      ...actor,
      events: ["comment", "mention"],
      item: issue,
      ...details,
      association: "MEMBER",
      objectKey: "comment:7",
      data: {
        action: "created",
        ...issueData,
        comment: {
          author: "grace",
          body: "thanks @openbot",
          url: "https://github.com/acme/widgets/issues/42#issuecomment-7",
        },
      },
    },
    eventName: "issue_comment",
    body: {
      ...base,
      action: "created",
      issue: subject,
      comment: {
        id: 7,
        body: "thanks @openbot",
        html_url: "https://github.com/acme/widgets/issues/42#issuecomment-7",
        author_association: "MEMBER",
        user: { login: "grace", type: "User" },
      },
    },
    bot: "openbot",
  },
  {
    name: "review-submitted",
    expected: {
      ...actor,
      events: ["pr.reviewSubmitted"],
      item: pull,
      ...details,
      association: "COLLABORATOR",
      baseBranch: "main",
      objectKey: "review:99",
      data: {
        action: "submitted",
        ...issueData,
        pullRequest: true,
        review: {
          author: "linus",
          state: "approved",
          body: "looks good",
          url: "https://github.com/acme/widgets/pull/42#pullrequestreview-99",
        },
      },
    },
    eventName: "pull_request_review",
    body: {
      ...base,
      action: "submitted",
      pull_request: subject,
      review: {
        id: 99,
        state: "approved",
        body: "looks good",
        html_url: "https://github.com/acme/widgets/pull/42#pullrequestreview-99",
        author_association: "COLLABORATOR",
        user: { login: "linus", type: "User" },
      },
    },
    bot: null,
  },
  {
    name: "check-suite-failed",
    expected: {
      ...actor,
      events: ["pr.checksFailed"],
      item: { ...pull, title: "" },
      ...details,
      association: null,
      labels: [],
      baseBranch: "main",
      objectKey: null,
      data: {
        action: "completed",
        number: 42,
        pullRequest: true,
        url: "https://github.com/acme/widgets/pull/42",
        checks: { conclusion: "failure", app: "ci-bot", headBranch: "feat-x" },
      },
    },
    eventName: "check_suite",
    body: {
      ...base,
      action: "completed",
      check_suite: {
        conclusion: "failure",
        head_branch: "feat-x",
        app: { name: "ci-bot" },
        pull_requests: [{ number: 42, base: { ref: "main" } }],
      },
    },
    bot: null,
  },
  {
    name: "bad-repo-null",
    expected: null,
    eventName: "issues",
    body: { repository: { full_name: "not a repo" }, sender: { login: "ada" }, action: "opened", issue: subject },
    bot: null,
  },
  {
    name: "unknown-action-null",
    expected: null,
    eventName: "issues",
    body: { ...base, action: "pinned", issue: subject },
    bot: null,
  },
];

const results: CaseResult[] = [];
for (const testCase of cases) {
  const native = githubEventFactsNative(testCase.eventName, testCase.body, testCase.bot);
  const parsedNative = native === null ? null : native === undefined ? undefined : JSON.parse(native);
  const nativeUsed = native !== undefined;
  results.push({
    name: testCase.name,
    pass: nativeUsed && same(parsedNative, testCase.expected),
    nativeUsed,
  });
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
  throw new Error(`${report.failed} github event facts case(s) differ. See ${join(outDir, "report.json")}`);
}
