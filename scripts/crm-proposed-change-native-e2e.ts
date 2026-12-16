import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CrmAgentChange, crmProposedChangeDecision } from "../src/backend/crm/crm-agent-view";
import { operations as crmProposedChangeOps } from "../src/backend/crm/crm-proposed-change-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "crm-proposed-change-native-e2e");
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
  process.env.OPENBOT_CRM_PROPOSED_CHANGE_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_CRM_PROPOSED_CHANGE_DISABLED;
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

function nativeFor(
  change: CrmAgentChange,
  resolved: { [key: string]: unknown },
): ReturnType<typeof crmProposedChangeOps.crmProposedChangeAllNative> {
  const changeRecord: Parameters<typeof crmProposedChangeOps.crmProposedChangeAllNative>[0]["change"] = JSON.parse(
    JSON.stringify(change),
  );
  return crmProposedChangeOps.crmProposedChangeAllNative({ change: changeRecord, resolved });
}

const cases: Case[] = [
  {
    name: "plan-create",
    run: () =>
      crmProposedChangeDecision(
        {
          kind: "plan-create",
          plan: { customerId: "c1", name: "Pro", amount: "129.00", every: "month", startsOn: "2026-01-01" },
        },
        { customerIdOut: "c1", amountMinor: 12900 },
      ),
    native: () =>
      nativeFor(
        {
          kind: "plan-create",
          plan: { customerId: "c1", name: "Pro", amount: "129.00", every: "month", startsOn: "2026-01-01" },
        },
        { customerIdOut: "c1", amountMinor: 12900 },
      ),
  },
  {
    name: "customer-create",
    run: () =>
      crmProposedChangeDecision(
        { kind: "customer-create", customer: { name: "Acme", currency: "usd", status: "active", tags: ["vip"] } },
        { statusId: "s1", currencyUpper: "USD", tagIds: ["t1"], customerIdOut: null },
      ),
    native: () =>
      nativeFor(
        { kind: "customer-create", customer: { name: "Acme", currency: "usd", status: "active", tags: ["vip"] } },
        { statusId: "s1", currencyUpper: "USD", tagIds: ["t1"], customerIdOut: null },
      ),
  },
  {
    name: "payment-paid",
    run: () =>
      crmProposedChangeDecision(
        { kind: "payment-paid", paymentIds: ["p1", "p1", "p2"], paidAt: null },
        { paymentIds: ["p1", "p2"], customerIdOut: "c9" },
      ),
    native: () =>
      nativeFor(
        { kind: "payment-paid", paymentIds: ["p1", "p1", "p2"], paidAt: null },
        { paymentIds: ["p1", "p2"], customerIdOut: "c9" },
      ),
  },
  {
    name: "plan-end",
    run: () =>
      crmProposedChangeDecision({ kind: "plan-end", planId: "pl1", endsOn: "2026-12-31" }, { customerIdOut: "c2" }),
    native: () => nativeFor({ kind: "plan-end", planId: "pl1", endsOn: "2026-12-31" }, { customerIdOut: "c2" }),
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
  throw new Error(`${report.failed} crm-proposed-change-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
