import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type DetectedChallenge, describeChallenge, httpSignInChallenge } from "../src/backend/browser-challenge";
import { readChallengeNative, widgetCheckboxNative } from "../src/backend/browser-challenge-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-challenge-native-e2e");

function libraryFile():
  | "openbot_browser_challenge.dll"
  | "libopenbot_browser_challenge.dylib"
  | "libopenbot_browser_challenge.so" {
  if (process.platform === "win32") return "openbot_browser_challenge.dll";
  if (process.platform === "darwin") return "libopenbot_browser_challenge.dylib";
  return "libopenbot_browser_challenge.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Outcome = { readonly value: unknown } | { readonly error: string };

function outcome(run: () => unknown): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

function detected(overrides: Partial<DetectedChallenge> = {}): DetectedChallenge {
  return {
    vendor: "cloudflare",
    kind: "interactive",
    signal: "turnstile-frame",
    checkbox: { x: 10, y: 20 },
    puzzle: false,
    ...overrides,
  };
}

const CASES: readonly DecodeCase[] = [
  { name: "describe-block", run: () => outcome(() => describeChallenge(detected({ kind: "block" }), null, 100)) },
  {
    name: "describe-checking",
    run: () => outcome(() => describeChallenge(detected({ kind: "non-interactive" }), null, 200, true)),
  },
  {
    name: "describe-noninteractive-not-checking",
    run: () => outcome(() => describeChallenge(detected({ kind: "non-interactive" }), null, 200)),
  },
  {
    name: "describe-after-takeover",
    run: () => outcome(() => describeChallenge(detected(), null, 300, false, null, true)),
  },
  {
    name: "describe-click-once",
    run: () => outcome(() => describeChallenge(detected(), null, 400, false, { x: 33, y: 44 })),
  },
  { name: "describe-needs-user", run: () => outcome(() => describeChallenge(detected({ checkbox: null }), null, 500)) },
  { name: "describe-cleared", run: () => outcome(() => describeChallenge(null, "cloudflare", 600)) },
  { name: "describe-none", run: () => outcome(() => describeChallenge(null, null, 700)) },
  { name: "http-sign-in", run: () => outcome(() => httpSignInChallenge()) },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_BROWSER_CHALLENGE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_BROWSER_CHALLENGE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_BROWSER_CHALLENGE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_BROWSER_CHALLENGE_DISABLED;
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

function directChecks(): void {
  let pass = true;
  try {
    assert.deepStrictEqual(
      readChallengeNative({
        vendor: "cloudflare",
        kind: "interactive",
        signal: "turnstile",
        checkbox: { x: 5, y: 6 },
        puzzle: true,
      }),
      {
        vendor: "cloudflare",
        kind: "interactive",
        signal: "turnstile",
        checkbox: { x: 5, y: 6 },
        puzzle: true,
      },
    );
    assert.strictEqual(readChallengeNative(null), null);
    assert.strictEqual(readChallengeNative("junk"), null);
    assert.strictEqual(readChallengeNative({ vendor: "v", kind: "weird", signal: "s" }), null);
    assert.deepStrictEqual(
      readChallengeNative({
        vendor: "v",
        kind: "block",
        signal: "s",
        checkbox: { x: -1, y: 5 },
        puzzle: 1,
      }),
      { vendor: "v", kind: "block", signal: "s", checkbox: null, puzzle: false },
    );
    assert.deepStrictEqual(
      widgetCheckboxNative({ left: 100, top: 50, width: 300, height: 80 }, { width: 1280, height: 720 }),
      { x: 128, y: 90 },
    );
    assert.strictEqual(
      widgetCheckboxNative({ left: 100, top: 50, width: 100, height: 80 }, { width: 1280, height: 720 }),
      null,
    );
    assert.strictEqual(
      widgetCheckboxNative({ left: 1100, top: 50, width: 300, height: 80 }, { width: 1280, height: 720 }),
      null,
    );
    assert.deepStrictEqual(
      widgetCheckboxNative({ left: 10.5, top: 20.25, width: 200, height: 51 }, { width: 800, height: 600 }),
      { x: 39, y: 46 },
    );
  } catch {
    pass = false;
  }
  process.env.OPENBOT_BROWSER_CHALLENGE_DISABLED = "1";
  const disabledUndefined =
    readChallengeNative({ vendor: "v", kind: "block", signal: "s" }) === undefined &&
    widgetCheckboxNative({ left: 0, top: 0, width: 300, height: 80 }, { width: 800, height: 600 }) === undefined &&
    httpSignInChallenge() !== undefined;
  delete process.env.OPENBOT_BROWSER_CHALLENGE_DISABLED;
  results.push({ name: "direct-decoder-checks", pass: pass && disabledUndefined });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_BROWSER_CHALLENGE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `browser challenge library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);
  directChecks();

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
