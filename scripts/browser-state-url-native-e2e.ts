import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  isPersistableBrowserUrl,
  isPersistableDecision,
  isXOnboardingLanding,
  persistentBrowserUrl,
  popupScrub,
  popupScrubDecision,
} from "../src/backend/browser-state";
import { operations as browserStateUrlOps } from "../src/backend/browser-state-url-native";

const X_HOSTS = new Set(["x.com", "www.x.com"]);

export function isXHost(hostname: string): boolean {
  return browserStateUrlOps.isXHostNative(hostname) ?? X_HOSTS.has(hostname);
}

function sharedThreadIdsDecision(value: unknown, limit: number, maxCount: number): string[] {
  const native = browserStateUrlOps.sharedThreadIdsFilterNative(value, limit, maxCount);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-state-url-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
}

function withDisabled<T>(run: () => T): T {
  process.env.OPENBOT_BROWSER_STATE_URL_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_BROWSER_STATE_URL_DISABLED;
  }
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: Case[] = [
  {
    name: "x-landing",
    run: () => isXOnboardingLanding("x.com", "/i/jf/onboarding/web"),
    native: () => browserStateUrlOps.isXOnboardingLandingNative("x.com", "/i/jf/onboarding/web"),
  },
  {
    name: "x-normal",
    run: () => isXOnboardingLanding("x.com", "/home"),
    native: () => browserStateUrlOps.isXOnboardingLandingNative("x.com", "/home"),
  },
  {
    name: "popup-scrubs-params",
    run: () => persistentBrowserUrl("https://example.com/cb?code=abc&keep=1#state=xyz&frag=2", { popup: true }),
    native: () => {
      const scrubbed = browserStateUrlOps.popupScrubNative(
        [
          ["code", "abc"],
          ["keep", "1"],
        ],
        [
          ["state", "xyz"],
          ["frag", "2"],
        ],
      );
      return scrubbed === undefined
        ? undefined
        : new URL(
            `https://example.com/cb?${new URLSearchParams(scrubbed.search)}#${new URLSearchParams(scrubbed.fragment)}`,
          ).toString();
    },
  },
  {
    name: "persistable-https",
    run: () => isPersistableBrowserUrl("https://example.com/"),
    native: () => browserStateUrlOps.isPersistableDecisionNative("https:"),
  },
  {
    name: "persistable-chrome",
    run: () => isPersistableBrowserUrl("chrome://settings"),
    native: () => browserStateUrlOps.isPersistableDecisionNative("chrome:"),
  },
  {
    name: "persistable-garbage",
    run: () => isPersistableBrowserUrl("not a url"),
    native: () => browserStateUrlOps.isPersistableDecisionNative(null),
  },
  {
    name: "persistable-decision-http",
    run: () => isPersistableDecision("http:"),
    native: () => browserStateUrlOps.isPersistableDecisionNative("http:"),
  },
  {
    name: "x-host-yes",
    run: () => isXHost("www.x.com"),
    native: () => browserStateUrlOps.isXHostNative("www.x.com"),
  },
  {
    name: "x-host-no",
    run: () => isXHost("example.com"),
    native: () => browserStateUrlOps.isXHostNative("example.com"),
  },
  {
    name: "shared-thread-ids",
    run: () => sharedThreadIdsDecision(["t1", "t1", "", "t2", 3], 64, 64),
    native: () => browserStateUrlOps.sharedThreadIdsFilterNative(["t1", "t1", "", "t2", 3], 64, 64),
  },
  {
    name: "popup-scrub",
    run: () =>
      popupScrubDecision(
        [
          ["code", "secret"],
          ["keep", "yes"],
        ],
        [["state", "abc"]],
      ),
    native: () =>
      browserStateUrlOps.popupScrubAllNative(
        [
          ["code", "secret"],
          ["keep", "yes"],
        ],
        [["state", "abc"]],
      ),
  },
  {
    name: "popup-scrub-direct",
    run: () =>
      popupScrub(
        [
          ["access_token", "t"],
          ["keep", "1"],
        ],
        [["oauth_verifier", "v"]],
      ),
    native: () =>
      browserStateUrlOps.popupScrubNative(
        [
          ["access_token", "t"],
          ["keep", "1"],
        ],
        [["oauth_verifier", "v"]],
      ),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = withDisabled(() => entry.run());
  const native = entry.native();
  const wired = entry.run();
  const fallback = withDisabled(() => entry.run());
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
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
  throw new Error(`${report.failed} browser-state-url-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
