import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentProviderCliName } from "@openbot/contracts/agent-providers";
import {
  providerCliNameOfNative,
  providerForAgentOfNative,
  providerLabelOfNative,
} from "../src/backend/agent/provider-labels-native";
import { providerForAgent, providerLabel } from "../src/backend/agent/thread-items";
import type { AgentProvider } from "../src/backend/agent-client";

function providerCliName(provider: AgentProvider): string {
  return providerCliNameOfNative(provider) ?? agentProviderCliName(provider);
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-labels-native-e2e");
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
  process.env.OPENBOT_PROVIDER_LABELS_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_PROVIDER_LABELS_DISABLED;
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

const cases: Case[] = [
  {
    name: "label-codex",
    run: () => providerLabel("codex"),
    native: () => providerLabelOfNative("codex"),
  },
  {
    name: "label-copilot",
    run: () => providerLabel("copilot"),
    native: () => providerLabelOfNative("copilot"),
  },
  {
    name: "label-acp",
    run: () => providerLabel("acp"),
    native: () => providerLabelOfNative("acp"),
  },
  {
    name: "for-agent-claude",
    run: () => providerForAgent({ provider: "claude" }),
    native: () => providerForAgentOfNative("claude"),
  },
  {
    name: "cli-name-mistral",
    run: () => providerCliName("mistral"),
    native: () => providerCliNameOfNative("mistral"),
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
  throw new Error(`${report.failed} provider-labels-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
