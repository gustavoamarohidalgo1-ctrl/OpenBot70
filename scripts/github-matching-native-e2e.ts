import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import * as githubNative from "../src/backend/workflows/github-event-facts-native";
import {
  type GitHubEventFacts,
  githubFilterRefuses,
  workflowGitHubPayload,
} from "../src/backend/workflows/github-matching";
import {
  githubEventFactsNative,
  githubFilterRefusesNative,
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

const outDir = join(import.meta.dir, "..", ".openbot-build", "github-matching-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => canonical(entry)).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const issueBody = {
  action: "opened",
  repository: { full_name: "acme/widgets" },
  sender: { login: "sam" },
  issue: {
    number: 7,
    title: "Bug report",
    body: "hi @openbot please look",
    user: { login: "sam", type: "User" },
    author_association: "MEMBER",
    labels: [{ name: "bug" }],
    state: "open",
    html_url: "https://github.com/acme/widgets/issues/7",
  },
};

const prBody = {
  ...issueBody,
  action: "closed",
  pull_request: {
    ...issueBody.issue,
    merged: true,
    base: { ref: "main" },
  },
};
const results: CaseResult[] = [];
function both(name: string, wiredFn: () => unknown, nativeFn: () => unknown): void {
  process.env.OPENBOT_GITHUB_MATCHING_DISABLED = "1";
  const expected = wiredFn();
  delete process.env.OPENBOT_GITHUB_MATCHING_DISABLED;
  const native = nativeFn();
  const wired = wiredFn();
  process.env.OPENBOT_GITHUB_MATCHING_DISABLED = "1";
  const fallback = wiredFn();
  delete process.env.OPENBOT_GITHUB_MATCHING_DISABLED;
  const pass =
    canonical(wired) === canonical(expected) &&
    canonical(fallback) === canonical(expected) &&
    canonical(native) === canonical(expected);
  results.push({ name, pass, nativeUsed: native !== undefined });
}
both(
  "facts-issue-opened",
  () => githubEventFacts("issues", issueBody, "openbot"),
  () => githubEventFactsNative("issues", issueBody, "openbot"),
);
both(
  "facts-pr-merged",
  () => githubEventFacts("pull_request", prBody, "openbot"),
  () => githubEventFactsNative("pull_request", prBody, "openbot"),
);
both(
  "facts-unknown-action",
  () => githubEventFacts("issues", { ...issueBody, action: "pinned" }, "openbot"),
  () => githubEventFactsNative("issues", { ...issueBody, action: "pinned" }, "openbot"),
);
both(
  "facts-bad-repo",
  () => githubEventFacts("issues", { ...issueBody, repository: { full_name: "bad" } }, null),
  () => githubEventFactsNative("issues", { ...issueBody, repository: { full_name: "bad" } }, null),
);
const factsOrNull = githubEventFacts("issues", issueBody, "openbot");
if (!factsOrNull) throw new Error("fixture facts missing");
const facts: GitHubEventFacts = factsOrNull;
both(
  "filter-notbot",
  () =>
    githubFilterRefuses(
      {
        id: "n1",
        kind: "trigger",
        at: { x: 0, y: 0 },
        fields: { trigger: "github", event: "issue.opened", filters: "notBot" },
      },
      { ...facts, actorIsBot: true },
    ),
  () =>
    githubFilterRefusesNative(
      {
        id: "n1",
        kind: "trigger",
        at: { x: 0, y: 0 },
        fields: { trigger: "github", event: "issue.opened", filters: "notBot" },
      },
      { ...facts, actorIsBot: true },
    ),
);
both(
  "payload",
  () => workflowGitHubPayload("n1", "d1", "issue.opened", facts, "2026-12-10T00:00:00.000Z"),
  () => workflowGitHubPayloadNative("n1", "d1", "issue.opened", facts, "2026-12-10T00:00:00.000Z"),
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
  throw new Error(`${report.failed} github matching case(s) differ. See ${join(outDir, "report.json")}`);
}
