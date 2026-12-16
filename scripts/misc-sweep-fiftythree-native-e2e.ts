import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as providerRuntimeOps } from "../src/backend/agent/provider-runtime-native";
import { setTurnContextNative, takeTurnContextNative } from "../src/backend/agent/turn-context-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-fiftythree-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(
  results,
  "set-upsert-all",
  setTurnContextNative({
    styleReminderTrue: true,
    hasMemory: true,
    memoryOffAdd: false,
    savedLoginsPresent: true,
    agentContext: "ctx",
    instructionsFilePresent: true,
    teammatesPresent: true,
    resume: false,
  }),
  {
    styleAction: "add",
    memoryAction: "upsert",
    memoryOffAdd: false,
    savedLoginsAction: "upsert",
    savedLoginsDelivered: "false",
    agentContextAction: "upsert",
    instructionsAction: "upsert",
    instructionsDelivered: "null",
    teammatesAction: "upsert",
    teammatesDelivered: "null",
  },
);
push(
  results,
  "set-memory-off",
  setTurnContextNative({
    styleReminderTrue: false,
    hasMemory: false,
    memoryOffAdd: true,
    savedLoginsPresent: false,
    agentContext: null,
    instructionsFilePresent: false,
    teammatesPresent: false,
    resume: true,
  }),
  {
    styleAction: "delete",
    memoryAction: "off",
    memoryOffAdd: true,
    savedLoginsAction: "skip",
    savedLoginsDelivered: "false",
    agentContextAction: "skip",
    instructionsAction: "skip",
    instructionsDelivered: "null",
    teammatesAction: "skip",
    teammatesDelivered: "null",
  },
);
push(
  results,
  "take-normal",
  takeTurnContextNative({
    command: false,
    stopNotePresent: true,
    hasMemory: true,
    hasTeammates: true,
    hasFile: false,
    hasLogins: true,
    hasContext: true,
    memoryOff: true,
    styleReminder: true,
    compacted: true,
    stopNoteUpdate: "NOTE",
    contextUpdate: "CTX",
    memoryUpdate: null,
    teammatesUpdate: "TM",
    instructionsUpdate: null,
    loginsUpdate: "LOGIN",
    memoryOffUpdate: "OFF",
    naturalReminder: "NATURAL",
    compactionReminder: "COMP",
  }),
  {
    blocks: ["NOTE", "CTX", "OFF", "TM", "LOGIN", "NATURAL", "COMP"],
    consumeStopNote: true,
    memoryMode: "current",
    teammatesMode: "current",
    fileMode: "keep",
    loginsMode: "current",
    contextMode: "current",
    clearMemoryOff: true,
    compactedOutcome: "reminded",
  },
);
push(
  results,
  "take-command",
  takeTurnContextNative({
    command: true,
    stopNotePresent: true,
    hasMemory: true,
    hasTeammates: true,
    hasFile: true,
    hasLogins: true,
    hasContext: true,
    memoryOff: true,
    styleReminder: true,
    compacted: true,
    stopNoteUpdate: "NOTE",
    contextUpdate: "CTX",
    memoryUpdate: "MEM",
    teammatesUpdate: "TM",
    instructionsUpdate: "FILE",
    loginsUpdate: "LOGIN",
    memoryOffUpdate: "OFF",
    naturalReminder: "NATURAL",
    compactionReminder: "COMP",
  }),
  {
    blocks: [],
    consumeStopNote: false,
    memoryMode: "null",
    teammatesMode: "undefined",
    fileMode: "undefined",
    loginsMode: "undefined",
    contextMode: "undefined",
    clearMemoryOff: false,
    compactedOutcome: "keep",
  },
);
push(
  results,
  "status-off",
  providerRuntimeOps.statusRowNative({
    off: true,
    providerId: "codex",
    providerState: "available",
    accountType: null,
    sourcePresent: true,
    sourceIsSystem: true,
    resolvedIncomplete: true,
    passedOverPresent: true,
    passedOverSource: "bundled",
    sourceForCompare: "system",
    lastErrorPresent: true,
    antigravityKey: false,
    codexApiKey: true,
    museKey: false,
    modelSourcePresent: false,
  }),
  {
    off: true,
    unverified: false,
    cliIncomplete: false,
    includeOtherCliVersion: false,
    includeLastError: false,
    apiKeyInUse: false,
  },
);
push(
  results,
  "status-muse-unverified",
  providerRuntimeOps.statusRowNative({
    off: false,
    providerId: "muse",
    providerState: "available",
    accountType: "muse-unverified",
    sourcePresent: false,
    sourceIsSystem: false,
    resolvedIncomplete: false,
    passedOverPresent: false,
    passedOverSource: null,
    sourceForCompare: null,
    lastErrorPresent: false,
    antigravityKey: false,
    codexApiKey: false,
    museKey: true,
    modelSourcePresent: false,
  }),
  {
    off: false,
    unverified: true,
    cliIncomplete: false,
    includeOtherCliVersion: false,
    includeLastError: false,
    apiKeyInUse: true,
  },
);
push(
  results,
  "status-codex-flags",
  providerRuntimeOps.statusRowNative({
    off: false,
    providerId: "codex",
    providerState: "available",
    accountType: "apiKey",
    sourcePresent: true,
    sourceIsSystem: true,
    resolvedIncomplete: true,
    passedOverPresent: true,
    passedOverSource: "bundled",
    sourceForCompare: "system",
    lastErrorPresent: true,
    antigravityKey: false,
    codexApiKey: true,
    museKey: false,
    modelSourcePresent: true,
  }),
  {
    off: false,
    unverified: false,
    cliIncomplete: true,
    includeOtherCliVersion: true,
    includeLastError: true,
    apiKeyInUse: true,
  },
);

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
  throw new Error(`${report.failed} misc sweep fiftythree case(s) differ. See ${join(outDir, "report.json")}`);
}
