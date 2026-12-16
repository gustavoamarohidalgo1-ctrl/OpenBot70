import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type WhatsAppCloseDecisionNative,
  whatsappCloseDecisionNative,
  whatsappSenderPolicyNative,
  operations as whatsappSessionOps,
} from "../src/backend/messaging/whatsapp/whatsapp-session-native";

function closeDecision(
  code: number | undefined,
  pairing: boolean,
  restartedOnce: boolean,
  codeShown: boolean,
): WhatsAppCloseDecisionNative {
  const native = whatsappCloseDecisionNative(code, pairing, restartedOnce, codeShown);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const BACKOFF_START_MS = 2_000;
const BACKOFF_MAX_MS = 30_000;
const BACKOFF_FACTOR = 1.8;
const BACKOFF_JITTER = 0.25;
function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const randomValue = random();
  const native = whatsappSessionOps.whatsappBackoffDelayNative(attempt, randomValue);
  if (native !== undefined) return native;
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_START_MS * BACKOFF_FACTOR ** attempt);
  return Math.round(base * (1 - BACKOFF_JITTER + 2 * BACKOFF_JITTER * randomValue));
}
const outDir = join(import.meta.dir, "..", ".openbot-build", "whatsapp-session-native-e2e");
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

function closeIs(
  code: number | undefined,
  pairing: boolean,
  restartedOnce: boolean,
  codeShown: boolean,
  expected: string,
): boolean {
  return (
    whatsappCloseDecisionNative(code, pairing, restartedOnce, codeShown) === expected &&
    closeDecision(code, pairing, restartedOnce, codeShown) === expected
  );
}

record("close:fatal-logged-out", closeIs(401, false, false, true, "fatal"), true);
record("close:fatal-forbidden", closeIs(403, false, false, true, "fatal"), true);
record("close:fatal-multidevice", closeIs(411, true, false, false, "fatal"), true);
record("close:replaced", closeIs(440, false, false, true, "replaced"), true);
record("close:restart-required", closeIs(515, true, false, false, "restart"), true);
record("close:pairing-unreachable-nocode", closeIs(undefined, true, false, false, "unreachable"), true);
record("close:pairing-unreachable-closed", closeIs(428, true, false, false, "unreachable"), true);
record("close:pairing-timeout-first", closeIs(408, true, false, true, "restart"), true);
record("close:pairing-timeout-after-restart", closeIs(408, true, true, true, "timeout"), true);
record("close:timeout-not-pairing", closeIs(408, false, true, true, "retry"), true);
record("close:no-code-not-pairing", closeIs(undefined, false, false, false, "retry"), true);
record("close:closed-not-pairing", closeIs(428, false, false, false, "retry"), true);
record("close:bad-session-retry", closeIs(500, true, true, true, "retry"), true);
record("close:pairing-shown-retry", closeIs(428, true, true, true, "retry"), true);

record("backoff:attempt0-random0", whatsappSessionOps.whatsappBackoffDelayNative(0, 0) === 1500, true);
record("backoff:attempt0-random-half", whatsappSessionOps.whatsappBackoffDelayNative(0, 0.5) === 2000, true);
record("backoff:attempt0-random1", whatsappSessionOps.whatsappBackoffDelayNative(0, 1) === 2500, true);
record("backoff:attempt1-random0", whatsappSessionOps.whatsappBackoffDelayNative(1, 0) === 2700, true);
record("backoff:attempt2-random0", whatsappSessionOps.whatsappBackoffDelayNative(2, 0) === 4860, true);
record("backoff:attempt4-rounding", whatsappSessionOps.whatsappBackoffDelayNative(4, 0) === 15746, true);
record("backoff:cap-attempt5", whatsappSessionOps.whatsappBackoffDelayNative(5, 0) === 22500, true);
record("backoff:cap-attempt100-half", whatsappSessionOps.whatsappBackoffDelayNative(100, 0.5) === 30000, true);
record("backoff:negative-attempt", whatsappSessionOps.whatsappBackoffDelayNative(-1, 0) === 833, true);
record("backoff:negative-two", whatsappSessionOps.whatsappBackoffDelayNative(-2, 0) === 463, true);

{
  const attempts = [0, 1, 2, 3, 4, 5, 10, -1, -2, 100, 2.5];
  const randoms = [0, 0.5, 0.999];
  for (const attempt of attempts) {
    for (const randomValue of randoms) {
      const native = whatsappSessionOps.whatsappBackoffDelayNative(attempt, randomValue);
      record(
        `backoff:table-${attempt}-${randomValue}`,
        native !== undefined && native === backoffDelay(attempt, () => randomValue),
        true,
      );
    }
  }
}

record(
  "wired:random-called-once",
  (() => {
    let calls = 0;
    const delay = backoffDelay(1, () => {
      calls += 1;
      return 0.5;
    });
    return delay === 3600 && calls === 1;
  })(),
  true,
);

record(
  "nonfinite:attempt-fallback",
  whatsappSessionOps.whatsappBackoffDelayNative(Number.NaN, 0.5) === undefined,
  false,
);
record(
  "nonfinite:random-fallback",
  whatsappSessionOps.whatsappBackoffDelayNative(1, Number.POSITIVE_INFINITY) === undefined,
  false,
);
record("nonfinite:wired-nan", Number.isNaN(backoffDelay(Number.NaN, () => 0.5)), false);
record("nonfinite:close-code-fallback", whatsappCloseDecisionNative(408.5, true, false, true) === undefined, false);

process.env.OPENBOT_WHATSAPP_SESSION_DISABLED = "1";
record("disabled-env:facade-undefined", whatsappCloseDecisionNative(401, false, false, true) === undefined, false);
delete process.env.OPENBOT_WHATSAPP_SESSION_DISABLED;
record("disabled-env:wired-close", closeDecision(401, false, false, true) === "fatal", false);
record(
  "disabled-env:wired-backoff-random-once",
  (() => {
    let calls = 0;
    const delay = backoffDelay(0, () => {
      calls += 1;
      return 0;
    });
    return delay === 1500 && calls === 1;
  })(),
  false,
);
delete process.env.OPENBOT_WHATSAPP_SESSION_DISABLED;

record(
  "sender-policy-and-groups",
  JSON.stringify(
    whatsappSenderPolicyNative([
      { id: "c1", kind: "contact", readOnly: false, everyMessage: false, name: " Ana " },
      { id: "c2", kind: "contact", readOnly: true, everyMessage: false, name: "12345" },
      { id: "g1", kind: "group", readOnly: false, everyMessage: true, name: "Team" },
      { id: "g2", kind: "group", readOnly: true, everyMessage: true, name: "Quiet" },
    ]),
  ) === '{"names":[["c1","Ana"],["c2",""]],"groups":["g1","g2"],"readOnly":["c2","g2"],"everyMessage":["g1"]}' &&
    JSON.stringify(
      whatsappSessionOps.whatsappGroupListNative(
        [
          { id: "g1", subject: "  Team  " },
          { id: "g2", subject: null },
        ],
        80,
      ),
    ) === '[{"id":"g1","name":"Team"},{"id":"g2","name":"g2"}]',
  true,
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
  throw new Error(`${report.failed} whatsapp session case(s) differ. See ${join(outDir, "report.json")}`);
}
