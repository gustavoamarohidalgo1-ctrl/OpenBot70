import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentModelOption } from "@openbot/contracts/ipc";
import { runnableStartingChoice } from "../src/backend/agent/model-choice";
import { runnableChoiceNative } from "../src/backend/agent/runnable-choice-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "runnable-choice-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly startingProvider: string;
  readonly pickerProviders: string[];
  readonly available: boolean[];
  readonly candidateIds: string[];
  readonly expected: number;
}

const cases: Case[] = [
  {
    name: "first-candidate",
    startingProvider: "codex",
    pickerProviders: ["claude", "codex", "grok"],
    available: [true, true, true],
    candidateIds: ["claude-1", "codex-1", "grok-1"],
    expected: 0,
  },
  {
    name: "skip-unavailable",
    startingProvider: "codex",
    pickerProviders: ["claude", "grok"],
    available: [false, true],
    candidateIds: ["claude-1", "grok-1"],
    expected: 1,
  },
  {
    name: "skip-empty-candidate",
    startingProvider: "codex",
    pickerProviders: ["claude", "grok"],
    available: [true, true],
    candidateIds: ["", "grok-1"],
    expected: 1,
  },
  {
    name: "none",
    startingProvider: "codex",
    pickerProviders: ["claude"],
    available: [true],
    candidateIds: [""],
    expected: -1,
  },
  {
    name: "no-starting",
    startingProvider: "",
    pickerProviders: ["claude"],
    available: [true],
    candidateIds: ["claude-1"],
    expected: -2,
  },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = runnableChoiceNative(
    entry.startingProvider,
    entry.pickerProviders,
    entry.available,
    entry.candidateIds,
  );
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}

const model: AgentModelOption = {
  provider: "codex",
  id: "gpt-5",
  name: "GPT-5",
  description: "",
  defaultReasoningEffort: "medium",
  supportedReasoningEfforts: ["medium"],
};
const signedOut = JSON.parse(JSON.stringify([{ id: "codex", state: "signed_out", version: null, message: null }]));
const availableNow = JSON.parse(JSON.stringify([{ id: "codex", state: "available", version: null, message: null }]));
function wired(providerStatus: Parameters<typeof runnableStartingChoice>[2]) {
  process.env.OPENBOT_RUNNABLE_CHOICE_DISABLED = "1";
  const expected = runnableStartingChoice([model], { provider: "codex", model: null }, providerStatus, {
    developmentDefaults: false,
    providerAvailable: () => true,
  });
  delete process.env.OPENBOT_RUNNABLE_CHOICE_DISABLED;
  const wired = runnableStartingChoice([model], { provider: "codex", model: null }, providerStatus, {
    developmentDefaults: false,
    providerAvailable: () => true,
  });
  process.env.OPENBOT_RUNNABLE_CHOICE_DISABLED = "1";
  const fallback = runnableStartingChoice([model], { provider: "codex", model: null }, providerStatus, {
    developmentDefaults: false,
    providerAvailable: () => true,
  });
  delete process.env.OPENBOT_RUNNABLE_CHOICE_DISABLED;
  return wired?.provider === expected?.provider &&
    wired?.model.id === expected?.model.id &&
    fallback?.provider === expected?.provider
    ? "ok"
    : "bad";
}
results.push({ name: "wired-signed-out", pass: wired(signedOut) === "ok", nativeUsed: true });
results.push({ name: "wired-available", pass: wired(availableNow) === "ok", nativeUsed: true });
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
  throw new Error(`${report.failed} runnable choice case(s) differ. See ${join(outDir, "report.json")}`);
}
