import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as instructionsResultOps } from "../src/backend/agent/instructions-result-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "instructions-result-native-e2e");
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
  process.env.OPENBOT_INSTRUCTIONS_RESULT_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_INSTRUCTIONS_RESULT_DISABLED;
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

interface AssembleInput {
  turnContext: boolean;
  provider: string;
  memoriesInTurns: boolean;
  instructionsFileInTurns: boolean;
  agentContextInTurns: boolean;
  responseStyle: string;
  passwordVault: boolean;
  instructionsFile: { readonly fileName: string; readonly file: string };
  instructions: string;
  agentContext: string;
  section: { readonly agentId: string };
  memoryContext: { readonly count: number };
}

function assembleTypeScript(
  input: AssembleInput,
): Parameters<typeof instructionsResultOps.instructionsResultAllNative>[0] {
  if (!input.turnContext) return { developerInstructions: input.instructions };
  return {
    developerInstructions: input.instructions,
    ...(input.memoriesInTurns ? { memoryContext: input.memoryContext } : {}),
    sectionTeammates: input.section,
    savedLogins: input.passwordVault,
    ...(input.instructionsFileInTurns ? { instructionsFile: input.instructionsFile } : {}),
    ...(input.agentContextInTurns ? { agentContext: input.agentContext } : {}),
    ...(input.responseStyle === "natural" && input.provider === "claude" ? { turnStyleReminder: true } : {}),
  };
}

const base: AssembleInput = {
  turnContext: true,
  provider: "claude",
  memoriesInTurns: true,
  instructionsFileInTurns: true,
  agentContextInTurns: true,
  responseStyle: "natural",
  passwordVault: true,
  instructionsFile: { fileName: "AGENTS.md", file: "rules" },
  instructions: "Be helpful.",
  agentContext: "agent context",
  section: { agentId: "a1" },
  memoryContext: { count: 2 },
};

const cases: Case[] = [
  {
    name: "turn-context-claude",
    run: () => assembleTypeScript(base),
    native: () => instructionsResultOps.instructionsResultAllNative({ ...base }),
  },
  {
    name: "no-turn-context",
    run: () => assembleTypeScript({ ...base, turnContext: false }),
    native: () => instructionsResultOps.instructionsResultAllNative({ ...base, turnContext: false }),
  },
  {
    name: "turn-context-codex",
    run: () => assembleTypeScript({ ...base, provider: "codex", memoriesInTurns: false, agentContextInTurns: false }),
    native: () =>
      instructionsResultOps.instructionsResultAllNative({
        ...base,
        provider: "codex",
        memoriesInTurns: false,
        agentContextInTurns: false,
      }),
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
  throw new Error(`${report.failed} instructions-result-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
