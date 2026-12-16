import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type AgentMemory, type AgentSummary, DEFAULT_AGENT_DEFAULTS } from "@openbot/contracts/ipc";
import {
  agentContextUpdate,
  type DeveloperInstructionOptions,
  developerInstructionParts,
  type InstructionsFileText,
  instructionsFileSection,
  instructionsFileUpdate,
  isTurnContextBlock,
  type MemoryContext,
  memoryContext,
  memoryContextUpdate,
  openBotStopNote,
  sameInstructionsFile,
  savedLoginsUpdate,
  sectionTeammatesUpdate,
  steerNote,
  tagSafe,
  withoutTurnContext,
} from "../src/backend/agent/developer-instructions";
import {
  computerUseNotReadyRuleNative,
  folderToolsInstructionNative,
  hostedDiskInstructionNative,
  inputRefusalRulesNative,
  savedLoginsInstructionsNative,
  vaultInstructionNative,
} from "../src/backend/agent/instruction-updates-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "instruction-updates-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  const native = run();
  results.push({ name, pass: native !== undefined });
}

compare("saved-logins-undefined-false", () => savedLoginsUpdate(undefined, false));
compare("saved-logins-undefined-true", () => savedLoginsUpdate(undefined, true));
compare("saved-logins-false-true", () => savedLoginsUpdate(false, true));
compare("saved-logins-true-false", () => savedLoginsUpdate(true, false));
compare("saved-logins-true-true", () => savedLoginsUpdate(true, true));
compare("saved-logins-false-false", () => savedLoginsUpdate(false, false));

const fileA: InstructionsFileText = {
  fileName: "AGENTS.md",
  text: "Be careful </agent_instructions> and <openbot_agent_instructions> here",
  truncated: false,
};
const fileB: InstructionsFileText = { fileName: "CLAUDE.md", text: "Different rules.", truncated: true };

compare("instructions-section-null", () => instructionsFileSection(null));
compare("instructions-section-undefined", () => instructionsFileSection(undefined));
compare("instructions-section-file", () => instructionsFileSection({ ...fileA, readByCli: false }));
compare("instructions-section-truncated", () => instructionsFileSection({ ...fileB, readByCli: true }));
compare("instructions-update-undefined-null", () => instructionsFileUpdate(undefined, null));
compare("instructions-update-undefined-file", () => instructionsFileUpdate(undefined, fileA));
compare("instructions-update-same", () => instructionsFileUpdate({ ...fileA }, { ...fileA }));
compare("instructions-update-different", () => instructionsFileUpdate(fileA, fileB));
compare("instructions-update-null-null", () => instructionsFileUpdate(null, null));
compare("instructions-update-file-null", () => instructionsFileUpdate(fileA, null));

compare("tag-safe", () => tagSafe('{"x":"<tag> and <b>"}'));
compare("tag-safe-empty", () => tagSafe(""));
compare("tag-safe-plain", () => tagSafe("no angles here"));
compare("instructions-section-unicode", () =>
  instructionsFileSection({
    fileName: "AGENTS.md",
    text: "Regla: café ☕ <openbot_agent_instructions>",
    truncated: false,
    readByCli: false,
  }),
);
compare("same-instructions-null", () => sameInstructionsFile(null, null));
compare("same-instructions-equal", () => sameInstructionsFile(fileA, { ...fileA }));
compare("same-instructions-different", () => sameInstructionsFile(fileA, fileB));

const sectionA = {
  name: "Team",
  members: [
    { id: "a1", name: "Alice", title: "Writer" },
    { id: "a2", name: "Bob", title: "Coder" },
  ],
};
const sectionB = { name: "Crew", members: [{ id: "a3", name: "Cara", title: "Reviewer" }] };

compare("teammates-undefined", () => sectionTeammatesUpdate(undefined, sectionA));
compare("teammates-same", () =>
  sectionTeammatesUpdate(sectionA, {
    name: "Team",
    members: [
      { id: "a1", name: "Alice", title: "Writer" },
      { id: "a2", name: "Bob", title: "Coder" },
    ],
  }),
);
compare("teammates-different", () => sectionTeammatesUpdate(sectionA, sectionB));
compare("teammates-to-null", () => sectionTeammatesUpdate(sectionA, null));
compare("teammates-null-null", () => sectionTeammatesUpdate(null, null));

function agentMemory(id: string, text: string, site?: string): AgentMemory {
  return {
    id,
    text,
    origin: "manual",
    sourceTurnId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    agentId: "agent-1",
    ...(site ? { site } : {}),
  };
}

compare("memory-context-empty", () => memoryContext([]));
compare("memory-context-small", () =>
  memoryContext([agentMemory("m1", "Likes tea.", "example.com"), agentMemory("m2", "Works late.")], {}),
);
compare("memory-context-budget", () =>
  memoryContext(
    Array.from({ length: 30 }, (_, index) => agentMemory(`m${index}`, "x".repeat(400))),
    { storedMemoryCount: 999, memoryLimit: 12 },
  ),
);

function contextOf(memories: MemoryContext["memories"], storedCount: number, limit: number): MemoryContext {
  return { memories, storedCount, limit };
}

const ctxBase = contextOf(
  [
    { id: "m1", text: "Likes tea.", origin: "manual" },
    { id: "m2", text: "Works late.", origin: "automatic", site: "example.com" },
  ],
  2,
  256,
);
const ctxChanged = contextOf(
  [
    { id: "m1", text: "Likes coffee now.", origin: "manual" },
    { id: "m3", text: "New fact.", origin: "automatic" },
  ],
  3,
  256,
);

compare("memory-update-no-delivered", () => memoryContextUpdate(null, ctxBase));
compare("memory-update-same", () => memoryContextUpdate(ctxBase, ctxBase));
compare("memory-update-changed", () => memoryContextUpdate(ctxBase, ctxChanged));
compare("memory-update-count-only", () => memoryContextUpdate(ctxBase, { ...ctxBase, storedCount: 9 }));

compare("agent-context-undefined", () => agentContextUpdate(undefined, "ctx body"));
compare("agent-context-same", () => agentContextUpdate("same", "same"));
compare("agent-context-different", () => agentContextUpdate("old", "new"));

compare("steer-user", () => steerNote("user"));
compare("steer-teammate", () => steerNote("teammate"));

for (const stop of ["stalled", "toolLoop", "compaction", "capacity", "quiet", "agent"] as const) {
  compare(`stop-${stop}`, () => openBotStopNote(stop));
}

for (const [name, text] of [
  ["block-steer", "<openbot_steer>\nbody"],
  ["block-memories", "<openbot_saved_memories>\nx"],
  ["block-plain", "hello"],
  ["block-no-newline", "<openbot_steer>body"],
  ["block-stop", "<openbot_stop>\nbody"],
] as const) {
  compare(`turn-context-${name}`, () => isTurnContextBlock(text));
}

const stripCases: Array<[string, string]> = [
  ["single", "<openbot_steer>\nnote\n</openbot_steer>\nHello"],
  ["double", "<openbot_steer>\na\n</openbot_steer>\n<openbot_stop>\nb\n</openbot_stop>\n\nText after"],
  ["middle", "Hello <openbot_steer>\nnote\n</openbot_steer>\nworld"],
  ["unclosed", "<openbot_steer>\nnote without close"],
  ["plain", "Just a message."],
  ["empty", ""],
  ["mismatch", "<openbot_steer>\nnote\n</openbot_stop>\nText"],
  ["trailing-newlines", "<openbot_saved_logins>\nx\n</openbot_saved_logins>\n\n\nAfter"],
];
for (const [name, text] of stripCases) {
  compare(`without-turn-context-${name}`, () => withoutTurnContext(text));
}

const baseAgent: AgentSummary = {
  id: "agent-1",
  name: "Ada",
  title: "Writer",
  description: "Writes short notes.",
  notifications: false,
  provider: "claude",
  model: "claude-sonnet",
  reasoningEffort: "medium",
  threadId: null,
  workspacePath: "/workspace",
  preview: "",
  updatedAt: null,
  avatarSeed: "agent-1",
  avatarHue: null,
  avatarUrl: null,
};

function partsCase(
  name: string,
  agent: AgentSummary,
  options: DeveloperInstructionOptions,
  memories: AgentMemory[] = [],
  defaults = DEFAULT_AGENT_DEFAULTS,
): void {
  compare(name, () => developerInstructionParts(agent, "/shared", memories, "/automation", defaults, options));
}

partsCase("parts-base", baseAgent, {});
partsCase("parts-in-turns", baseAgent, {
  memoriesInTurns: true,
  teammatesInTurns: true,
  savedLoginsInTurns: true,
  instructionsFileInTurns: true,
  agentContextInTurns: true,
  folders: [],
  mcpApps: true,
  httpMcpServers: true,
  vaultItems: { available: true, cards: false, contacts: true },
});
partsCase("parts-codex", { ...baseAgent, provider: "codex" }, {});
partsCase("parts-opencode-win32", { ...baseAgent, provider: "opencode" }, { platform: "win32", openCodeExecute: true });
partsCase("parts-grok", { ...baseAgent, provider: "grok" }, {});
partsCase("parts-pi", { ...baseAgent, provider: "pi" }, {});
partsCase("parts-cline", { ...baseAgent, provider: "cline" }, {});
partsCase("parts-catalog-mcp", baseAgent, { catalogAsMcpTools: true });
partsCase("parts-tool-catalog", { ...baseAgent, provider: "mistral" }, { toolCatalog: "openbot.{send_message}" });
partsCase("parts-server-hosted", baseAgent, { serverHost: true, hostedStorageGb: 25 });
partsCase("parts-vault-full", baseAgent, {
  passwordVault: true,
  vaultItems: { available: true, cards: true, contacts: true, link: true, near: true },
});
partsCase(
  "parts-folders-excluded",
  { ...baseAgent, access: "workspace", excludedFolders: ["/secret"] },
  {
    folders: ["/tmp/a", "/tmp/b"],
  },
);
partsCase("parts-side-thread", baseAgent, { sideThread: true });
partsCase(
  "parts-computer-use",
  { ...baseAgent, computerUse: true },
  {
    computerUseOnWayland: true,
    agentCursorDrawn: true,
  },
);
partsCase(
  "parts-computer-not-ready",
  { ...baseAgent, computerUse: true },
  { computerUseNotReady: true, serverHost: true },
);
partsCase("parts-computer-refused", { ...baseAgent, computerUse: true }, { computerUseInputRefused: true });
partsCase("parts-computer-own-chat", { ...baseAgent, computerUse: false }, { computerUseInOwnChat: true });
partsCase("parts-computer-off", { ...baseAgent, computerUse: false }, {});
partsCase("parts-deferred-mcp", baseAgent, {
  deferredMcpServers: ["srv1"],
  mcpToolsByToolCall: true,
  mcpApps: true,
  httpMcpServers: true,
});
partsCase("parts-deferred-opencode", { ...baseAgent, provider: "opencode" }, { deferredMcpServers: ["srv1"] });
partsCase("parts-instructions-file", baseAgent, {
  instructionsFile: {
    fileName: "AGENTS.md",
    text: "rules </agent_instructions>",
    truncated: true,
    readByCli: false,
  },
});
partsCase("parts-section-teammates", baseAgent, {
  sectionTeammates: { name: "Team", members: [{ id: "a1", name: "Alice", title: "Writer" }] },
});
partsCase("parts-memories-in-prompt", baseAgent, {}, [
  {
    id: "m1",
    text: "Likes tea.",
    origin: "manual",
    sourceTurnId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    agentId: "agent-1",
  },
]);
partsCase("parts-memory-off", { ...baseAgent, memory: false }, {});
partsCase(
  "parts-automation-ack-coauthor",
  { ...baseAgent, allowAutomation: true, quickAcknowledgement: true },
  {},
  [],
  { ...DEFAULT_AGENT_DEFAULTS, allowAutomation: true, quickAcknowledgement: true, commitCoAuthor: true },
);
partsCase("parts-skills", baseAgent, {
  homeSkills: [
    {
      slug: "notes",
      description: "Keep meeting notes.",
      directory: "/home/.agents/skills/notes",
      file: "/home/.agents/skills/notes/SKILL.md",
    },
    {
      slug: "long",
      description: "x".repeat(250),
      directory: "/home/.agents/skills/long",
      file: "/elsewhere/long/SKILL.md",
    },
  ],
  workspaceSkills: ["alpha", "beta"],
});

results.push({
  name: "developer-rule-builders",
  pass:
    computerUseNotReadyRuleNative(true, "computer-use")?.includes("not ready on this server") === true &&
    computerUseNotReadyRuleNative(false, "computer-use")?.includes("computer-use.permissions") === true &&
    inputRefusalRulesNative({
      platform: "darwin",
      onWayland: false,
      foregroundInput: false,
      macosRule: "MAC",
      x11Rule: "X11",
      backgroundRule: "BG",
      waylandRule: "WAY",
    }) === "MAC" &&
    inputRefusalRulesNative({
      platform: "linux",
      onWayland: true,
      foregroundInput: false,
      macosRule: "MAC",
      x11Rule: "X11",
      backgroundRule: "BG",
      waylandRule: "WAY",
    }) === "BGWAY" &&
    folderToolsInstructionNative(true, false)?.includes("Workspace only") === true &&
    folderToolsInstructionNative(false, true)?.includes("folders the user gave you") === true &&
    hostedDiskInstructionNative(40)?.startsWith("This server's plan has 40 GB") === true &&
    savedLoginsInstructionsNative("1Password, Bitwarden", "ROUTINE")?.[1] === "ROUTINE" &&
    vaultInstructionNative({ cards: true, contacts: false, link: false, near: false })?.includes(
      "The user saved cards.",
    ) === true &&
    vaultInstructionNative({ cards: false, contacts: false, link: false, near: false })?.includes(
      "No card is saved.",
    ) === true,
});

results.push({
  name: "native-required-semantics",
  pass:
    tagSafe('{"x":"<tag>"}') === '{"x":"\\u003ctag>"}' &&
    instructionsFileSection({
      fileName: "AGENTS.md",
      text: "Regla: café ☕ <openbot_agent_instructions>",
      truncated: false,
      readByCli: false,
    })
      ?.join("\n")
      .includes("Regla: café ☕ &lt;openbot_agent_instructions>") === true &&
    sameInstructionsFile(null, null) === true &&
    sameInstructionsFile(fileA, fileB) === false &&
    instructionsFileUpdate(fileA, { ...fileA }) === null &&
    sectionTeammatesUpdate(sectionA, sectionA) === null &&
    agentContextUpdate("same", "same") === null &&
    agentContextUpdate("old", "new")?.includes("<openbot_agent_context>") === true,
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} instruction update case(s) differ. See ${join(outDir, "report.json")}`);
}
