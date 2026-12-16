import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { WorkflowGitHubDelivery, WorkflowGitHubItem } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  type GitHubActionRecord,
  toDelivery,
  toGitHubAction,
  toItem,
  toWaiting,
  type WaitingGitHubDelivery,
} from "../src/backend/workflows/workflow-github-store";
import { workflowGitHubObjectIdNative } from "../src/backend/workflows/workflow-github-store-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/workflow-github-store-native-e2e");

function libraryFile():
  | "openbot_workflow_github_store.dll"
  | "libopenbot_workflow_github_store.dylib"
  | "libopenbot_workflow_github_store.so" {
  if (process.platform === "win32") return "openbot_workflow_github_store.dll";
  if (process.platform === "darwin") return "libopenbot_workflow_github_store.dylib";
  return "libopenbot_workflow_github_store.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Decoded = WorkflowGitHubItem | WaitingGitHubDelivery | WorkflowGitHubDelivery | GitHubActionRecord;
type Outcome = { readonly value: Decoded } | { readonly error: string };

function outcome(run: () => Decoded): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function itemRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    repository: "owner/repo",
    number: 12,
    pull_request: 1,
    title: "Fix bug",
    ...overrides,
  };
}

function waitingRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    workflow_id: "workflow-1",
    node_id: "node-1",
    delivery_id: "delivery-1",
    payload: "{}",
    caused_by_bot: 1,
    ...itemRow(),
    ...overrides,
  };
}

function deliveryRow(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    delivery_id: "delivery-1",
    node_id: "node-1",
    event: "pr.opened",
    repository: "owner/repo",
    number: 12,
    pull_request: 1,
    title: "Fix bug",
    received_at: "2026-01-01T00:00:00.000Z",
    outcome: "started",
    reason: null,
    run_id: "run-1",
    ...overrides,
  };
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

const CASES: readonly DecodeCase[] = [
  { name: "item-normal-pr", run: () => outcome(() => toItem(itemRow())) },
  { name: "item-not-pr", run: () => outcome(() => toItem(itemRow({ pull_request: 0 }))) },
  { name: "item-pr-two-is-false", run: () => outcome(() => toItem(itemRow({ pull_request: 2 }))) },
  {
    name: "item-invalid-repository-throws",
    run: () => outcome(() => toItem(itemRow({ repository: 5 }))),
  },
  { name: "waiting-normal", run: () => outcome(() => toWaiting(waitingRow())) },
  {
    name: "waiting-not-bot",
    run: () => outcome(() => toWaiting(waitingRow({ caused_by_bot: 0 }))),
  },
  { name: "delivery-with-item", run: () => outcome(() => toDelivery(deliveryRow())) },
  {
    name: "delivery-no-item-skipped",
    run: () =>
      outcome(() =>
        toDelivery(
          deliveryRow({
            number: null,
            repository: null,
            pull_request: null,
            title: null,
            outcome: "skipped",
            reason: "offline",
            run_id: null,
          }),
        ),
      ),
  },
  {
    name: "delivery-invalid-event-throws",
    run: () => outcome(() => toDelivery(deliveryRow({ event: "bogus" }))),
  },
  {
    name: "delivery-invalid-reason-throws",
    run: () => outcome(() => toDelivery(deliveryRow({ reason: "bogus" }))),
  },
  {
    name: "action-normal",
    run: () => outcome(() => toGitHubAction({ step_id: "step-1", number: 12, status: "done", object_id: "a\nb" })),
  },
  {
    name: "action-null-number-no-keys",
    run: () => outcome(() => toGitHubAction({ step_id: "step-1", number: null, status: "sending", object_id: null })),
  },
  {
    name: "action-invalid-status-throws",
    run: () => outcome(() => toGitHubAction({ step_id: "step-1", number: 1, status: "bogus", object_id: null })),
  },
];

function compare(entry: DecodeCase): void {
  process.env.OPENBOT_WORKFLOW_GITHUB_STORE_DISABLED = "1";
  const expected = entry.run();
  delete process.env.OPENBOT_WORKFLOW_GITHUB_STORE_DISABLED;
  const native = entry.run();
  process.env.OPENBOT_WORKFLOW_GITHUB_STORE_DISABLED = "1";
  const fallback = entry.run();
  delete process.env.OPENBOT_WORKFLOW_GITHUB_STORE_DISABLED;
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_WORKFLOW_GITHUB_STORE_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `workflow github store library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);

  let directPass = workflowGitHubObjectIdNative(["a", "b"]) === "a\nb" && workflowGitHubObjectIdNative([]) === null;
  process.env.OPENBOT_WORKFLOW_GITHUB_STORE_DISABLED = "1";
  directPass = directPass && workflowGitHubObjectIdNative(["a"]) === undefined;
  delete process.env.OPENBOT_WORKFLOW_GITHUB_STORE_DISABLED;
  results.push({ name: "direct-object-id-native-and-disabled", pass: directPass });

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
