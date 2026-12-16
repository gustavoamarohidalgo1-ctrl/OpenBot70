import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DashboardStore } from "../src/backend/dashboard-store";
import {
  dashboardFilterAgentNative,
  dashboardGoneAgentsNative,
  dashboardKeptCountNative,
} from "../src/backend/dashboard-store-native";
import { runCauseEffect } from "../src/backend/effect-boundary";

const outDir = join(import.meta.dir, "..", ".openbot-build", "dashboard-counts-native-e2e");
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

{
  const calls: string[] = [];
  const native = dashboardKeptCountNative(["a1", "a2", "a1", "a3"], (agentId) => {
    calls.push(agentId);
    return agentId !== "a2";
  });
  record(
    "count:mixed-verdicts",
    native === 3 && JSON.stringify(calls) === JSON.stringify(["a1", "a2", "a1", "a3"]),
    native !== undefined,
  );
}

{
  const native = dashboardKeptCountNative([], () => true);
  record("count:empty", native === 0, native !== undefined);
}

record("count:nonascii-fallback", dashboardKeptCountNative(["café"], () => true) === undefined, false);

record("filter:present", JSON.stringify(dashboardFilterAgentNative(["a1", "a2", "a1", "a3"], "a1")) === "[1,3]", true);
record("filter:absent", JSON.stringify(dashboardFilterAgentNative(["a1", "a2"], "zz")) === "[0,1]", true);
record("filter:nonascii-fallback", dashboardFilterAgentNative(["café"], "café") === undefined, false);

{
  const calls: string[] = [];
  const native = dashboardGoneAgentsNative(["a1", "a2", "a1", "a3", "a2"], (agentId) => {
    calls.push(agentId);
    return agentId === "a1";
  });
  record(
    "gone:mixed-first-seen",
    native !== undefined &&
      JSON.stringify(native) === JSON.stringify(["a2", "a3"]) &&
      JSON.stringify(calls) === JSON.stringify(["a1", "a2", "a3"]),
    native !== undefined,
  );
}

{
  const native = dashboardGoneAgentsNative(["a1", "a2"], () => true);
  record("gone:all-living", native !== undefined && native.length === 0, native !== undefined);
}

{
  const native = dashboardGoneAgentsNative(["a1", "a2"], () => false);
  record(
    "gone:none-living",
    native !== undefined && JSON.stringify(native) === JSON.stringify(["a1", "a2"]),
    native !== undefined,
  );
}

record("gone:nonascii-fallback", dashboardGoneAgentsNative(["café"], () => false) === undefined, false);

process.env.OPENBOT_DASHBOARD_COUNTS_DISABLED = "1";
record("disabled-env:count-fallback", dashboardKeptCountNative(["a1"], () => true) === undefined, false);
record("disabled-env:gone-fallback", dashboardGoneAgentsNative(["a1"], () => true) === undefined, false);
delete process.env.OPENBOT_DASHBOARD_COUNTS_DISABLED;

{
  const directory = await mkdtemp(join(tmpdir(), "openbot-dashboard-counts-"));
  const store = new DashboardStore(join(directory, "openbot-dashboard-v1.json"));
  await runCauseEffect(store.initialize());
  await runCauseEffect(
    store.mutate({
      type: "add",
      card: { id: "card-1", agentId: "agent-a", title: "One", body: { kind: "text", text: "hello" } },
    }),
  );
  await runCauseEffect(
    store.mutate({
      type: "add",
      card: { id: "card-2", agentId: "agent-b", title: "Two", body: { kind: "text", text: "world" } },
    }),
  );
  await runCauseEffect(
    store.mutate({
      type: "add",
      card: { id: "card-3", agentId: "agent-a", title: "Three", body: { kind: "text", text: "again" } },
    }),
  );
  const keepCalls: string[] = [];
  const kept = store.cardCount((agentId) => {
    keepCalls.push(agentId);
    return agentId === "agent-a";
  });
  record(
    "wired:card-count-with-thunk",
    kept === 2 && JSON.stringify(keepCalls) === JSON.stringify(["agent-a", "agent-b", "agent-a"]),
    true,
  );
  record("wired:card-count-no-thunk", store.cardCount() === 3, true);
  const afterRemove = await runCauseEffect(store.removeAgent("agent-a"));
  record("wired:remove-agent", afterRemove.cards.length === 1 && afterRemove.cards[0]?.agentId === "agent-b", true);
  await runCauseEffect(
    store.mutate({
      type: "add",
      card: { id: "card-4", agentId: "agent-gone", title: "Gone", body: { kind: "text", text: "bye" } },
    }),
  );
  await runCauseEffect(store.reconcileAgents(new Set(["agent-b"])));
  const snapshot = store.getSnapshot();
  record("wired:reconcile-removes-gone", snapshot.cards.length === 1 && snapshot.cards[0]?.agentId === "agent-b", true);
  await runCauseEffect(store.flush());
}

process.env.OPENBOT_DASHBOARD_COUNTS_DISABLED = "1";

{
  const directory = await mkdtemp(join(tmpdir(), "openbot-dashboard-counts-disabled-"));
  const store = new DashboardStore(join(directory, "openbot-dashboard-v1.json"));
  await runCauseEffect(store.initialize());
  await runCauseEffect(
    store.mutate({
      type: "add",
      card: { id: "card-1", agentId: "agent-a", title: "One", body: { kind: "text", text: "hello" } },
    }),
  );
  record("wired:disabled-env-fallback", store.cardCount(() => true) === 1 && store.cardCount() === 1, false);
}
delete process.env.OPENBOT_DASHBOARD_COUNTS_DISABLED;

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
  throw new Error(`${report.failed} dashboard counts case(s) differ. See ${join(outDir, "report.json")}`);
}
