import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { EventFilter } from "@openbot/contracts/ipc-events";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  webhookRoutineSummary,
  webhookSecretKeyName,
  webhookToolTrigger,
} from "../src/backend/agent/webhook-routine-tool";

const OUT = resolve(import.meta.dirname, "../.openbot-build/webhook-routine-parity-e2e");

function libraryFile():
  | "openbot_webhook_routine.dll"
  | "libopenbot_webhook_routine.dylib"
  | "libopenbot_webhook_routine.so" {
  if (process.platform === "win32") return "openbot_webhook_routine.dll";
  if (process.platform === "darwin") return "libopenbot_webhook_routine.dylib";
  return "libopenbot_webhook_routine.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_WEBHOOK_ROUTINE_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_WEBHOOK_ROUTINE_DISABLED;
  const native = run();
  process.env.OPENBOT_WEBHOOK_ROUTINE_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_WEBHOOK_ROUTINE_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

type Outcome = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string };

function runTrigger(args: DynamicRecord, current?: { eventType: string | null; filters: EventFilter[] }): Outcome {
  try {
    return { ok: true, value: webhookToolTrigger(args, current) };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

const CURRENT = { eventType: "orders.created", filters: [{ pointer: "/type", value: "x" }] };

const TRIGGER_CASES: readonly {
  readonly name: string;
  readonly args: DynamicRecord;
  readonly current?: typeof CURRENT;
}[] = [
  { name: "trigger-defaults-from-current", args: {}, current: CURRENT },
  { name: "trigger-no-current-no-args", args: {} },
  { name: "trigger-explicit-trimmed", args: { eventType: "  orders.created  ", filters: [] } },
  { name: "trigger-explicit-null", args: { eventType: null, filters: [] } },
  { name: "trigger-eventtype-number", args: { eventType: 42, filters: [] } },
  { name: "trigger-eventtype-blank", args: { eventType: "   ", filters: [] } },
  { name: "trigger-eventtype-empty", args: { eventType: "", filters: [] } },
  {
    name: "trigger-filters-valid",
    args: {
      eventType: "orders.created",
      filters: [
        { pointer: "/type", value: "x" },
        { pointer: "", value: null },
        { pointer: "/a~0b", value: 1.5 },
        { pointer: "/a~1b", value: true },
      ],
    },
  },
  { name: "trigger-filters-tilde-invalid", args: { filters: [{ pointer: "/a~2b", value: 1 }] } },
  { name: "trigger-filters-tilde-end", args: { filters: [{ pointer: "/a~", value: 1 }] } },
  { name: "trigger-filters-no-slash", args: { filters: [{ pointer: "abc", value: 1 }] } },
  { name: "trigger-filters-long-pointer", args: { filters: [{ pointer: `/${"a".repeat(2048)}`, value: 1 }] } },
  { name: "trigger-filters-value-object", args: { filters: [{ pointer: "/x", value: { nested: 1 } }] } },
  { name: "trigger-filters-not-array", args: { filters: "nope" } },
  { name: "trigger-filters-missing-value", args: { filters: [{ pointer: "/x" }] } },
  { name: "trigger-filters-infinity-gate", args: { filters: [{ pointer: "/x", value: Number.POSITIVE_INFINITY }] } },
  { name: "trigger-eventtype-nonascii", args: { eventType: "café.events", filters: [] } },
];

const SECRET_CASES: readonly { readonly name: string; readonly routineId: string }[] = [
  { name: "secret-uuid", routineId: "123e4567-e89b-1234-5678-1234567890ab" },
  { name: "secret-mixed-case", routineId: "AbC-123-xYz" },
  { name: "secret-empty", routineId: "" },
  { name: "secret-only-dashes", routineId: "---" },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_WEBHOOK_ROUTINE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `webhook routine library not found at ${libraryPath}`);

  for (const entry of TRIGGER_CASES) {
    compare(entry.name, () => runTrigger(entry.args, entry.current));
  }
  for (const entry of SECRET_CASES) {
    compare(entry.name, () => webhookSecretKeyName(entry.routineId));
  }
  compare("summary-basic", () =>
    webhookRoutineSummary({
      id: "r1",
      name: "Orders",
      active: true,
      trigger: {
        eventType: "orders.created",
        filters: [{ pointer: "/type", value: "x" }],
        url: "https://hooks.example/r1",
      },
    }),
  );
  compare("summary-null-url", () =>
    webhookRoutineSummary({
      id: "r2",
      name: "Idle",
      active: false,
      trigger: { eventType: null, filters: [], url: null },
    }),
  );

  assert.deepEqual(runTrigger({}, CURRENT), {
    ok: true,
    value: { eventType: "orders.created", filters: [{ pointer: "/type", value: "x" }] },
  });
  assert.equal(
    webhookSecretKeyName("123e4567-e89b-1234-5678-1234567890ab"),
    "WEBHOOK_SECRET_123E4567E89B123456781234567890AB",
  );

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
