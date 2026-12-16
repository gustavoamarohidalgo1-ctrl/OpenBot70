import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasEarlierChatDecision } from "../src/backend/agent/handoff-history";
import { earlierPlanDecision } from "../src/backend/agent/plan-continuation";

const out = join(import.meta.dirname, "..", ".openbot-build", "earlier-plan-native-e2e");
mkdirSync(out, { recursive: true });

const plan = { explanation: "e", steps: [] };
const cases: string[] = [];

assert.deepEqual(
  earlierPlanDecision("t2", [
    { turnId: "t1", itemType: "plan-continuation", stopped: false, plan },
    { turnId: "t2", itemType: "plan-continuation", stopped: false, plan: null },
  ]),
  plan,
);
cases.push("finds-earlier-plan");
assert.equal(
  earlierPlanDecision("t3", [
    { turnId: "t1", itemType: "plan-continuation", stopped: false, plan },
    { turnId: "t2", itemType: "notice", stopped: true, plan: null },
  ]),
  null,
);
cases.push("stopped-notice-wins");
assert.equal(earlierPlanDecision("t9", [{ turnId: "t1", itemType: "text", stopped: false, plan: null }]), null);
cases.push("no-plan");
assert.equal(hasEarlierChatDecision(true, 1), true);
assert.equal(hasEarlierChatDecision(true, 0), false);
assert.equal(hasEarlierChatDecision(false, 3), false);
cases.push("earlier-chat");

writeFileSync(join(out, "report.json"), `${JSON.stringify({ ok: true, cases }, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ ok: true, cases })}\n`);
