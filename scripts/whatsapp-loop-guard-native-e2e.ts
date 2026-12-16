import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type SelfChatLimitInput,
  type SelfChatLimitOutcome,
  WhatsAppSelfChatLimit,
} from "../src/backend/messaging/whatsapp/whatsapp-loop-guard";
import { selfChatLimitNative } from "../src/backend/messaging/whatsapp/whatsapp-loop-guard-native";

function selfChatLimitDecision(input: SelfChatLimitInput): SelfChatLimitOutcome {
  const native = selfChatLimitNative(input);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "whatsapp-loop-guard-native-e2e");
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

function input(over: Partial<SelfChatLimitInput>): SelfChatLimitInput {
  return {
    at: 10_000,
    isCancel: false,
    spans: [],
    pausedUntil: 0,
    spanMs: 1_000,
    keptMs: 10_000,
    pauseMs: 60_000,
    windows: [[10_000, 30]],
    ...over,
  };
}

function same(inputValue: SelfChatLimitInput, expected: unknown): boolean {
  return JSON.stringify(selfChatLimitNative(inputValue)) === JSON.stringify(expected);
}

record(
  "cancel:unchanged-duplicates",
  same(input({ at: 50_000, isCancel: true, spans: [1, 1, 2], pausedUntil: 999_999 }), {
    action: "allow",
    spans: [1, 1, 2],
    pausedUntil: 999_999,
  }),
  true,
);
record(
  "paused:unchanged",
  same(input({ at: 1_000, spans: [3, 3], pausedUntil: 5_000 }), {
    action: "paused",
    spans: [3, 3],
    pausedUntil: 5_000,
  }),
  true,
);
record("fresh:allow-current-span", same(input({}), { action: "allow", spans: [10], pausedUntil: 0 }), true);
record(
  "prune:kept-bound-strict",
  same(input({ at: 20_000, spans: [9, 10, 11] }), {
    action: "allow",
    spans: [11, 20],
    pausedUntil: 0,
  }),
  true,
);
record(
  "dedupe:first-seen-order",
  same(input({ at: 20_000, spans: [11, 11, 12, 11, 13] }), {
    action: "allow",
    spans: [11, 12, 13, 20],
    pausedUntil: 0,
  }),
  true,
);
record(
  "current:existing-position-kept",
  same(input({ at: 20_000, spans: [20, 11] }), {
    action: "allow",
    spans: [20, 11],
    pausedUntil: 0,
  }),
  true,
);
record(
  "window:breach-pauses",
  same(input({ at: 20_000, spans: [11, 12, 13], windows: [[10_000, 2]] }), {
    action: "pause",
    spans: [],
    pausedUntil: 80_000,
  }),
  true,
);
record(
  "window:equal-count-allows",
  same(input({ at: 20_000, spans: [11, 12], windows: [[10_000, 3]] }), {
    action: "allow",
    spans: [11, 12, 20],
    pausedUntil: 0,
  }),
  true,
);
record(
  "window:second-window-breaches",
  same(
    input({
      at: 100_000,
      spans: [95, 96, 97],
      keptMs: 100_000,
      windows: [
        [10_000, 10],
        [60_000, 2],
      ],
    }),
    { action: "pause", spans: [], pausedUntil: 160_000 },
  ),
  true,
);
record(
  "custom:span-ms",
  same(input({ spanMs: 500, keptMs: 1_000, spans: [18, 19], windows: [[100_000, 10]] }), {
    action: "allow",
    spans: [19, 20],
    pausedUntil: 0,
  }),
  true,
);
record(
  "custom:pause-ms",
  same(input({ at: 20_000, spans: [11, 12, 13], windows: [[10_000, 2]], pauseMs: 5_000 }), {
    action: "pause",
    spans: [],
    pausedUntil: 25_000,
  }),
  true,
);
record(
  "negative:floor-spans",
  same(input({ at: -1_500, spans: [-12, -3], pausedUntil: -100_000, windows: [[100_000, 10]] }), {
    action: "allow",
    spans: [-3, -2],
    pausedUntil: -100_000,
  }),
  true,
);
record(
  "wired:decision",
  JSON.stringify(selfChatLimitDecision(input({}))) === JSON.stringify({ action: "allow", spans: [10], pausedUntil: 0 }),
  true,
);

record("fallback:nan-at", selfChatLimitNative(input({ at: Number.NaN })) === undefined, false);
record(
  "fallback:infinite-span",
  selfChatLimitNative(input({ spans: [Number.POSITIVE_INFINITY] })) === undefined,
  false,
);
record("fallback:zero-span-ms", selfChatLimitNative(input({ spanMs: 0 })) === undefined, false);
record(
  "fallback:zero-span-ms-wired",
  (() => {
    const outcome = selfChatLimitDecision(input({ at: 1_000, spanMs: 0, windows: [] }));
    return outcome.action === "allow" && outcome.spans[0] === Number.POSITIVE_INFINITY;
  })(),
  false,
);

{
  const limit = new WhatsAppSelfChatLimit();
  const first = limit.check(10_000, "hello");
  const second = limit.check(10_000, "hello again");
  record(
    "wired:class-fresh-allow",
    first === "allow" && second === "allow" && JSON.stringify(limit.snapshot().spans) === "[1]",
    true,
  );
  limit.restore([5, 5, 9], 0);
  const third = limit.check(100_000, "hello");
  record(
    "wired:class-restored-spans",
    third === "allow" && JSON.stringify(limit.snapshot().spans) === "[5,9,10]",
    true,
  );
  limit.restore([], 999_999);
  record("wired:class-paused", limit.check(1_000, "hello") === "paused", true);
  record("wired:class-cancel-allows", limit.check(1_000, "cancel") === "allow", true);
}

process.env.OPENBOT_WHATSAPP_LOOP_GUARD_DISABLED = "1";
record("disabled-env:facade-undefined", selfChatLimitNative(input({})) === undefined, false);
record(
  "disabled-env:wired-fallback",
  JSON.stringify(selfChatLimitDecision(input({}))) === JSON.stringify({ action: "allow", spans: [10], pausedUntil: 0 }),
  false,
);
delete process.env.OPENBOT_WHATSAPP_LOOP_GUARD_DISABLED;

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
  throw new Error(`${report.failed} whatsapp loop guard case(s) differ. See ${join(outDir, "report.json")}`);
}
