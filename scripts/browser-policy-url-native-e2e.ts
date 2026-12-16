import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isAllowedMainUrl, logUrlHost } from "../src/backend/browser-policy-decisions";
import {
  isAllowedMainUrlNative,
  logUrlHostNative,
  setRequestHeaderEntriesNative,
} from "../src/backend/browser-policy-url-native";

function setRequestHeader(headers: Record<string, string>, name: string, value: string): void {
  const entries = setRequestHeaderEntriesNative(Object.entries(headers), name, value);
  if (entries === undefined) throw new Error("Native operation is unavailable.");
  for (const key of Object.keys(headers)) delete headers[key];
  for (const [key, text] of entries) headers[key] = text;
}
const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-policy-url-native-e2e");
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
  process.env.OPENBOT_BROWSER_POLICY_URL_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_BROWSER_POLICY_URL_DISABLED;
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
    name: "blank-allowed",
    run: () => isAllowedMainUrl("about:blank"),
    native: () => isAllowedMainUrlNative("about:blank", false),
  },
  {
    name: "https-allowed",
    run: () => isAllowedMainUrl("https://example.com/"),
    native: () => isAllowedMainUrlNative("https://example.com/", true),
  },
  {
    name: "chrome-denied",
    run: () => isAllowedMainUrl("chrome://settings"),
    native: () => isAllowedMainUrlNative("chrome://settings", false),
  },
  {
    name: "log-host",
    run: () => logUrlHost("https://example.com/path"),
    native: () => logUrlHostNative("example.com"),
  },
  {
    name: "log-host-garbage",
    run: () => logUrlHost("not a url"),
    native: () => logUrlHostNative(null) ?? undefined,
  },
  {
    name: "header-set",
    run: () => {
      const headers: Record<string, string> = { "x-other": "1" };
      setRequestHeader(headers, "X-Test", "v");
      return headers;
    },
    native: () => {
      const entries = setRequestHeaderEntriesNative([["x-other", "1"]], "X-Test", "v");
      return entries === undefined ? undefined : Object.fromEntries(entries);
    },
  },
  {
    name: "header-replace-case",
    run: () => {
      const headers: Record<string, string> = { "x-test": "old", Keep: "1" };
      setRequestHeader(headers, "X-Test", "new");
      return headers;
    },
    native: () => {
      const entries = setRequestHeaderEntriesNative(
        [
          ["x-test", "old"],
          ["Keep", "1"],
        ],
        "X-Test",
        "new",
      );
      return entries === undefined ? undefined : Object.fromEntries(entries);
    },
  },
  {
    name: "header-replace-exact",
    run: () => {
      const headers: Record<string, string> = { "X-Test": "old", Keep: "1" };
      setRequestHeader(headers, "X-Test", "new");
      return headers;
    },
    native: () => {
      const entries = setRequestHeaderEntriesNative(
        [
          ["X-Test", "old"],
          ["Keep", "1"],
        ],
        "X-Test",
        "new",
      );
      return entries === undefined ? undefined : Object.fromEntries(entries);
    },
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
  throw new Error(`${report.failed} browser-policy-url-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
