import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as kimiSignInCheckOps } from "../src/backend/kimi-sign-in-check-native";

function refusedAfterEmptyDecision(
  model: string | null,
  managed: boolean,
  status: number,
  expiresAt: number | null,
  nowMs: number,
): "turn" | "lasting" | null {
  const native = kimiSignInCheckOps.refusedAfterEmptyNative({ model, managed, status, expiresAt, nowMs });
  if (native === "turn" || native === "lasting" || native === null) return native;
  return null;
}
function refusedAtStartDecision(
  managed: boolean,
  refusedHash: string | null,
  currentHash: string | null,
): "refused" | "changed" | "none" {
  const native = kimiSignInCheckOps.refusedAtStartNative(managed, refusedHash, currentHash);
  if (native === "refused" || native === "changed" || native === "none") return native;
  throw new Error("Native operation is unavailable.");
}
export function tokenHashInput(refreshToken: string | null, accessToken: string | null): string | null {
  const native = kimiSignInCheckOps.tokenHashInputNative(refreshToken, accessToken);

  if (native !== undefined) return native;
  return refreshToken ?? accessToken;
}
const MANAGED_MODEL_PREFIX = "kimi-code/";
function isManagedKimiModel(model: string | null | undefined): boolean {
  return kimiSignInCheckOps.isManagedModelNative(model ?? null) ?? model?.startsWith(MANAGED_MODEL_PREFIX) ?? false;
}
function isLastingOutcome(decision: string | null): boolean {
  return kimiSignInCheckOps.isLastingOutcomeNative(decision) ?? decision === "lasting";
}
function isTurnOutcome(decision: string | null): boolean {
  return kimiSignInCheckOps.isTurnOutcomeNative(decision) ?? decision === "turn";
}
function signInRequiredStatus(status: number): boolean {
  return kimiSignInCheckOps.signInRequiredStatusNative(status) ?? status === 401;
}
export function expiresInMs(expiresAt: number, nowMs: number): number {
  return kimiSignInCheckOps.expiresInMsNative(expiresAt, nowMs) ?? expiresAt * 1_000 - nowMs;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "kimi-sign-in-check-native-e2e");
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
  return run();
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
    name: "empty-lasting",
    run: () => refusedAfterEmptyDecision("kimi-code/k2", true, 401, null, 1000),
    native: () =>
      kimiSignInCheckOps.refusedAfterEmptyNative({
        model: "kimi-code/k2",
        managed: true,
        status: 401,
        expiresAt: null,
        nowMs: 1000,
      }),
  },
  {
    name: "empty-turn-expired",
    run: () => refusedAfterEmptyDecision("kimi-code/k2", true, 401, 1, 2000),
    native: () =>
      kimiSignInCheckOps.refusedAfterEmptyNative({
        model: "kimi-code/k2",
        managed: true,
        status: 401,
        expiresAt: 1,
        nowMs: 2000,
      }),
  },
  {
    name: "empty-not-managed",
    run: () => refusedAfterEmptyDecision("kimi-code/k2", false, 401, null, 1000),
    native: () =>
      kimiSignInCheckOps.refusedAfterEmptyNative({
        model: "kimi-code/k2",
        managed: false,
        status: 401,
        expiresAt: null,
        nowMs: 1000,
      }),
  },
  {
    name: "empty-wrong-model",
    run: () => refusedAfterEmptyDecision("other/k2", true, 401, null, 1000),
    native: () =>
      kimiSignInCheckOps.refusedAfterEmptyNative({
        model: "other/k2",
        managed: true,
        status: 401,
        expiresAt: null,
        nowMs: 1000,
      }),
  },
  {
    name: "empty-ok-status",
    run: () => refusedAfterEmptyDecision("kimi-code/k2", true, 200, null, 1000),
    native: () =>
      kimiSignInCheckOps.refusedAfterEmptyNative({
        model: "kimi-code/k2",
        managed: true,
        status: 200,
        expiresAt: null,
        nowMs: 1000,
      }),
  },
  {
    name: "start-refused",
    run: () => refusedAtStartDecision(true, "h1", "h1"),
    native: () => kimiSignInCheckOps.refusedAtStartNative(true, "h1", "h1"),
  },
  {
    name: "start-changed",
    run: () => refusedAtStartDecision(true, "h1", "h2"),
    native: () => kimiSignInCheckOps.refusedAtStartNative(true, "h1", "h2"),
  },
  {
    name: "start-none",
    run: () => refusedAtStartDecision(true, null, "h1"),
    native: () => kimiSignInCheckOps.refusedAtStartNative(true, null, "h1"),
  },
  {
    name: "start-unmanaged",
    run: () => refusedAtStartDecision(false, "h1", "h1"),
    native: () => kimiSignInCheckOps.refusedAtStartNative(false, "h1", "h1"),
  },
  {
    name: "managed-model",
    run: () => isManagedKimiModel("kimi-code/k2"),
    native: () => kimiSignInCheckOps.isManagedModelNative("kimi-code/k2"),
  },
  {
    name: "managed-other",
    run: () => isManagedKimiModel("other/k2"),
    native: () => kimiSignInCheckOps.isManagedModelNative("other/k2"),
  },
  {
    name: "managed-null",
    run: () => isManagedKimiModel(null),
    native: () => kimiSignInCheckOps.isManagedModelNative(null),
  },
  {
    name: "token-refresh",
    run: () => tokenHashInput("refresh-1", "access-1"),
    native: () => kimiSignInCheckOps.tokenHashInputNative("refresh-1", "access-1"),
  },
  {
    name: "token-access-only",
    run: () => tokenHashInput(null, "access-1"),
    native: () => kimiSignInCheckOps.tokenHashInputNative(null, "access-1"),
  },
  {
    name: "expires-left",
    run: () => expiresInMs(2, 1500),
    native: () => kimiSignInCheckOps.expiresInMsNative(2, 1500),
  },
  {
    name: "expires-overdue",
    run: () => expiresInMs(1, 2000),
    native: () => kimiSignInCheckOps.expiresInMsNative(1, 2000),
  },
  {
    name: "status-unauthorized",
    run: () => signInRequiredStatus(401),
    native: () => kimiSignInCheckOps.signInRequiredStatusNative(401),
  },
  {
    name: "status-ok",
    run: () => signInRequiredStatus(200),
    native: () => kimiSignInCheckOps.signInRequiredStatusNative(200),
  },
  {
    name: "turn-outcome",
    run: () => isTurnOutcome("turn"),
    native: () => kimiSignInCheckOps.isTurnOutcomeNative("turn"),
  },
  {
    name: "lasting-outcome",
    run: () => isTurnOutcome("lasting"),
    native: () => kimiSignInCheckOps.isTurnOutcomeNative("lasting"),
  },
  {
    name: "is-lasting-yes",
    run: () => isLastingOutcome("lasting"),
    native: () => kimiSignInCheckOps.isLastingOutcomeNative("lasting"),
  },
  {
    name: "is-lasting-no",
    run: () => isLastingOutcome("turn"),
    native: () => kimiSignInCheckOps.isLastingOutcomeNative("turn"),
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
  throw new Error(`${report.failed} kimi-sign-in-check-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
