import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { stepPlace, stepText, USER_BROWSING_RETENTION_MS, UserBrowsingLog } from "../src/backend/user-browsing-log";
import {
  keptIndexesNative,
  recordDecisionNative,
  stepPlaceNative,
  stepTextNative,
} from "../src/backend/user-browsing-log-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "user-browsing-log-native-e2e");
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

const textCases: Array<{ text: string; limit: number; expected: string }> = [
  { text: "a  b\tc\nd", limit: 80, expected: "a b c d" },
  { text: "  padded  ", limit: 80, expected: "padded" },
  { text: "x".repeat(100), limit: 80, expected: `${"x".repeat(79)}…` },
  { text: "abc", limit: 3, expected: "abc" },
  { text: "abcd", limit: 3, expected: "ab…" },
  { text: "abcd", limit: 1, expected: "…" },
  { text: "", limit: 80, expected: "" },
];

for (const entry of textCases) {
  const native = stepTextNative(entry.text, entry.limit);
  const wired = stepText(entry.text, entry.limit);
  record(
    `text:${JSON.stringify(entry.text.slice(0, 12))}:${entry.limit}`,
    native === entry.expected && wired === entry.expected,
    native !== undefined,
  );
}

const placeCases: Array<{ url: string; expected: { host: string; path: string } | null }> = [
  {
    url: "https://example.com/users/123e4567-e89b-12d3-a456-426614174000/profile",
    expected: { host: "example.com", path: "/users/:id/profile" },
  },
  { url: "https://example.com/", expected: { host: "example.com", path: "/" } },
  { url: "ftp://example.com/file", expected: null },
  { url: "not a url", expected: null },
  {
    url: "https://sub.example.com/a/123/b/deadbeefcafe1234",
    expected: { host: "sub.example.com", path: "/a/123/b/:id" },
  },
  {
    url: "https://example.com/abcdefghijklmnop/page",
    expected: { host: "example.com", path: "/abcdefghijklmnop/page" },
  },
  {
    url: "https://example.com/abc-def-1234567/page",
    expected: { host: "example.com", path: "/:id/page" },
  },
  {
    url: "https://example.com/abcd1234efgh5678/page",
    expected: { host: "example.com", path: "/:id/page" },
  },
  {
    url: `https://example.com/${"a".repeat(40)}`,
    expected: { host: "example.com", path: "/:id" },
  },
];

for (const entry of placeCases) {
  const native = stepPlaceNative(
    (() => {
      try {
        const parsed = new URL(entry.url);
        return {
          protocolOk: parsed.protocol === "http:" || parsed.protocol === "https:",
          hostname: parsed.hostname,
          segments: parsed.pathname.split("/"),
        };
      } catch {
        return { protocolOk: false, hostname: "", segments: [] };
      }
    })(),
    120,
  );
  const wired = stepPlace(entry.url);
  record(`place:${entry.url.slice(0, 40)}`, same(native, entry.expected) && same(wired, entry.expected), true);
}

const decisionCases: Array<{
  name: string;
  input: Parameters<typeof recordDecisionNative>[0];
  expected: string;
}> = [
  {
    name: "append-no-last",
    input: { stepKind: "page", lastKind: null, sameHostPath: false, titleUndefined: false, sameTitle: false },
    expected: "append",
  },
  {
    name: "append-other-kind",
    input: { stepKind: "click", lastKind: "page", sameHostPath: true, titleUndefined: false, sameTitle: false },
    expected: "append",
  },
  {
    name: "append-different-place",
    input: { stepKind: "page", lastKind: "page", sameHostPath: false, titleUndefined: false, sameTitle: false },
    expected: "append",
  },
  {
    name: "noop-title-undefined",
    input: { stepKind: "page", lastKind: "page", sameHostPath: true, titleUndefined: true, sameTitle: false },
    expected: "noop",
  },
  {
    name: "noop-same-title",
    input: { stepKind: "page", lastKind: "page", sameHostPath: true, titleUndefined: false, sameTitle: true },
    expected: "noop",
  },
  {
    name: "replace-title",
    input: { stepKind: "page", lastKind: "page", sameHostPath: true, titleUndefined: false, sameTitle: false },
    expected: "replaceTitle",
  },
];

for (const entry of decisionCases) {
  const native = recordDecisionNative(entry.input);
  record(`decision:${entry.name}`, native === entry.expected, native !== undefined);
}

const keptCases: Array<{ ats: number[]; threshold: number; expected: number[] }> = [
  { ats: [], threshold: 5, expected: [] },
  { ats: [1, 5, 6, 10], threshold: 5, expected: [2, 3] },
  { ats: [5, 5], threshold: 5, expected: [] },
  { ats: [6], threshold: 5, expected: [0] },
];

for (const entry of keptCases) {
  const native = keptIndexesNative(entry.ats, entry.threshold);
  record(`kept:${entry.ats.join(",")}`, same(native, entry.expected), native !== undefined);
}

interface WiredOutcome {
  pending: unknown;
  afterReview: unknown;
  afterPruneLoad: unknown;
}

async function wiredRun(disabled: boolean): Promise<WiredOutcome> {
  if (disabled) process.env.OPENBOT_USER_BROWSING_LOG_DISABLED = "1";
  else delete process.env.OPENBOT_USER_BROWSING_LOG_DISABLED;
  const root = await mkdtemp(join(tmpdir(), "openbot-user-browsing-native-"));
  let nowValue = 1_000_000;
  const log = new UserBrowsingLog(join(root, "steps.json"), () => nowValue);
  await Effect.runPromise(log.record("agent-1", { kind: "page", host: "example.com", path: "/a", title: "First" }));
  nowValue = 1_001_000;
  await Effect.runPromise(log.record("agent-1", { kind: "page", host: "example.com", path: "/a", title: "First" }));
  nowValue = 1_002_000;
  await Effect.runPromise(log.record("agent-1", { kind: "page", host: "example.com", path: "/a", title: "Renamed" }));
  nowValue = 1_003_000;
  await Effect.runPromise(log.record("agent-1", { kind: "click", host: "example.com", path: "/a" }));
  nowValue = 1_004_000;
  const pending = await Effect.runPromise(log.pending("agent-1"));
  await Effect.runPromise(log.reviewed("agent-1", 1_002_500));
  const afterReview = await Effect.runPromise(log.pending("agent-1"));
  nowValue = 1_004_000 + USER_BROWSING_RETENTION_MS + 1;
  const fresh = new UserBrowsingLog(join(root, "steps.json"), () => nowValue);
  const afterPruneLoad = await Effect.runPromise(fresh.pending("agent-1"));
  return { pending, afterReview, afterPruneLoad };
}

const wiredExpected = await wiredRun(true);
const wiredActual = await wiredRun(false);
record(
  "wired:log-flow",
  same(wiredActual, wiredExpected) &&
    same(wiredActual.pending, [
      { kind: "page", host: "example.com", path: "/a", title: "Renamed", at: 1_002_000 },
      { kind: "click", host: "example.com", path: "/a", at: 1_003_000 },
    ]) &&
    same(wiredActual.afterReview, [{ kind: "click", host: "example.com", path: "/a", at: 1_003_000 }]) &&
    same(wiredActual.afterPruneLoad, []),
  true,
);

process.env.OPENBOT_USER_BROWSING_LOG_DISABLED = "1";
const disabledText = stepTextNative("hello world", 80);
const disabledKept = keptIndexesNative([1], 0);
delete process.env.OPENBOT_USER_BROWSING_LOG_DISABLED;
record("disabled:facade-fallback", disabledText === undefined && disabledKept === undefined, false);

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
  throw new Error(`${report.failed} user browsing log case(s) differ. See ${join(outDir, "report.json")}`);
}
