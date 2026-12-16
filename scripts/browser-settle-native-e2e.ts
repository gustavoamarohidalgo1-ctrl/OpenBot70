import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import type { SendCommand } from "../src/backend/browser-cdp-values";
import { waitForSettle } from "../src/backend/browser-settle";
import { browserSettleEmptyWaitNative, browserSettleLimitNative } from "../src/backend/browser-settle-native";

function settleEmptyWaitMs(nowMs: number, loadEndMs: number, complete: boolean): number {
  const native = browserSettleEmptyWaitNative(nowMs, loadEndMs, complete);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-settle-native-e2e");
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

interface EmptyCase {
  readonly name: string;
  readonly nowMs: number;
  readonly loadEndMs: number;
  readonly complete: boolean;
  readonly expected: number;
}

const emptyCases: EmptyCase[] = [
  { name: "young-load-inside-window", nowMs: 1000, loadEndMs: 800, complete: false, expected: 300 },
  { name: "young-load-outside-window", nowMs: 2000, loadEndMs: 100, complete: false, expected: 0 },
  { name: "young-no-load-complete", nowMs: 1000, loadEndMs: 0, complete: true, expected: 0 },
  { name: "young-no-load-incomplete", nowMs: 1000, loadEndMs: 0, complete: false, expected: 1000 },
  { name: "at-young-threshold", nowMs: 2500, loadEndMs: 2400, complete: false, expected: 0 },
  { name: "past-young-threshold", nowMs: 5000, loadEndMs: 0, complete: false, expected: 0 },
  { name: "young-fractional", nowMs: 1000.5, loadEndMs: 800.25, complete: false, expected: 299.75 },
];

for (const entry of emptyCases) {
  const native = browserSettleEmptyWaitNative(entry.nowMs, entry.loadEndMs, entry.complete);
  record(`empty:${entry.name}`, native === entry.expected, native !== undefined);
  record(
    `empty-wired:${entry.name}`,
    settleEmptyWaitMs(entry.nowMs, entry.loadEndMs, entry.complete) === entry.expected,
    native !== undefined,
  );
}

record("empty:nan-fallback", browserSettleEmptyWaitNative(Number.NaN, 0, false) === undefined, false);
record("limit:zero", browserSettleLimitNative(0) === 1, true);
record("limit:negative", browserSettleLimitNative(-50) === 1, true);
record("limit:fractional", browserSettleLimitNative(12.9) === 12, true);
record("limit:large", browserSettleLimitNative(60_000) === 60_000, true);
record("limit:one", browserSettleLimitNative(1) === 1, true);
record("limit:nan-fallback", browserSettleLimitNative(Number.NaN) === undefined, false);
record("limit:infinite-fallback", browserSettleLimitNative(Number.POSITIVE_INFINITY) === undefined, false);

process.env.OPENBOT_BROWSER_SETTLE_DISABLED = "1";
record("disabled-env:empty-fallback", browserSettleEmptyWaitNative(1000, 0, false) === undefined, false);
record("disabled-env:limit-fallback", browserSettleLimitNative(12.9) === undefined, false);
record("disabled-env:wired-fallback", settleEmptyWaitMs(1000, 800, false) === 300, false);
delete process.env.OPENBOT_BROWSER_SETTLE_DISABLED;

function fakeSend(expressions: string[]): SendCommand {
  return (method: string, params?: DynamicRecord) =>
    Effect.sync(() => {
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "frame-1" } } };
      }
      if (method === "Page.createIsolatedWorld") {
        return { executionContextId: 9 };
      }
      if (method === "Runtime.evaluate") {
        const expression = typeof params?.expression === "string" ? params.expression : "";
        expressions.push(expression);
        return { result: { type: "boolean", value: true } };
      }
      return {};
    });
}

{
  const expressions: string[] = [];
  const result = await Effect.runPromise(waitForSettle(fakeSend(expressions), false, 1234.9));
  const expression = expressions[0] ?? "";
  record(
    "wired:limit-floored-in-expression",
    result === true && expression.includes(", 1234)") && !expression.includes("1234.9"),
    true,
  );
}

{
  const expressions: string[] = [];
  const result = await Effect.runPromise(waitForSettle(fakeSend(expressions), true, 0));
  const expression = expressions[0] ?? "";
  record(
    "wired:limit-minimum-one",
    result === true && expression.includes(", 1)") && expression.includes("changed && !busy()"),
    true,
  );
}

process.env.OPENBOT_BROWSER_SETTLE_DISABLED = "1";

{
  const expressions: string[] = [];
  const result = await Effect.runPromise(waitForSettle(fakeSend(expressions), false, 2500.7));
  const expression = expressions[0] ?? "";
  record("wired:disabled-env-limit-fallback", result === true && expression.includes(", 2500)"), false);
}
delete process.env.OPENBOT_BROWSER_SETTLE_DISABLED;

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
  throw new Error(`${report.failed} browser settle case(s) differ. See ${join(outDir, "report.json")}`);
}
