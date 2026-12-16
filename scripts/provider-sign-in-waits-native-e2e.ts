import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ProviderSignInWaits } from "../src/backend/agent/provider-sign-in-waits";
import {
  type ProviderSignInWaitEntry,
  providerSignInClearNative,
  providerSignInNoteNative,
} from "../src/backend/agent/provider-sign-in-waits-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-sign-in-waits-native-e2e");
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

interface NoteCase {
  readonly name: string;
  readonly current: string | null;
  readonly provider: string;
  readonly expected: boolean;
}

const noteCases: NoteCase[] = [
  { name: "no-current-wait", current: null, provider: "claude", expected: true },
  { name: "same-provider", current: "claude", provider: "claude", expected: false },
  { name: "different-provider", current: "claude", provider: "codex", expected: true },
  { name: "empty-provider-same", current: "", provider: "", expected: false },
];

for (const entry of noteCases) {
  const native = providerSignInNoteNative(entry.current, entry.provider);
  record(`note:${entry.name}`, native === entry.expected, native !== undefined);
}

interface ClearCase {
  readonly name: string;
  readonly entries: readonly ProviderSignInWaitEntry[];
  readonly exists: Readonly<Record<string, boolean>>;
  readonly expected: readonly string[];
  readonly expectedCalls: readonly string[];
}

const clearCases: ClearCase[] = [
  {
    name: "available-clears",
    entries: [{ agentId: "a1", available: true }],
    exists: { a1: true },
    expected: ["a1"],
    expectedCalls: [],
  },
  {
    name: "unavailable-existing-keeps",
    entries: [{ agentId: "a1", available: false }],
    exists: { a1: true },
    expected: [],
    expectedCalls: ["a1"],
  },
  {
    name: "unavailable-missing-clears",
    entries: [{ agentId: "a1", available: false }],
    exists: { a1: false },
    expected: ["a1"],
    expectedCalls: ["a1"],
  },
  {
    name: "mixed-keeps-entry-order",
    entries: [
      { agentId: "a1", available: false },
      { agentId: "a2", available: true },
      { agentId: "a3", available: false },
      { agentId: "a4", available: false },
    ],
    exists: { a1: true, a3: false, a4: true },
    expected: ["a2", "a3"],
    expectedCalls: ["a1", "a3", "a4"],
  },
  { name: "empty-entries", entries: [], exists: {}, expected: [], expectedCalls: [] },
];

for (const entry of clearCases) {
  const calls: string[] = [];
  const native = providerSignInClearNative(entry.entries, (agentId) => {
    calls.push(agentId);
    return entry.exists[agentId] ?? false;
  });
  const pass =
    native !== undefined &&
    JSON.stringify(native) === JSON.stringify(entry.expected) &&
    JSON.stringify(calls) === JSON.stringify(entry.expectedCalls);
  record(`clear:${entry.name}`, pass, native !== undefined);
}

{
  let calls = 0;
  const native = providerSignInClearNative([{ agentId: "café-1", available: false }], () => {
    calls += 1;
    return false;
  });
  record("clear-nonascii-fallback", native === undefined && calls === 0, false);
}

{
  const store = new Set(["agent-1"]);
  const waits = new ProviderSignInWaits((agentId) => store.has(agentId));
  const events: string[] = [];
  waits.on("signInWait", (wait) => {
    events.push(`${wait.agentId}:${wait.provider}`);
  });
  waits.note("agent-1", "claude");
  waits.note("agent-1", "claude");
  waits.note("agent-1", "codex");
  waits.note("agent-2", "claude");
  record(
    "wired:note-emits-once-per-change",
    JSON.stringify(events) === JSON.stringify(["agent-1:claude", "agent-1:codex", "agent-2:claude"]),
    true,
  );
}

{
  const store = new Set(["agent-1", "agent-2"]);
  const waits = new ProviderSignInWaits((agentId) => store.has(agentId));
  const events: string[] = [];
  waits.on("signInWait", (wait) => {
    events.push(`${wait.agentId}:${wait.provider}`);
  });
  waits.note("agent-1", "claude");
  waits.note("agent-2", "codex");
  waits.note("agent-3", "grok");
  events.length = 0;
  waits.statusChanged({
    providers: [{ id: "claude", state: "available", version: null, message: null }],
  });
  waits.note("agent-1", "claude");
  waits.note("agent-2", "codex");
  waits.note("agent-3", "grok");
  record(
    "wired:status-clears-available-and-missing",
    JSON.stringify(events) === JSON.stringify(["agent-1:claude", "agent-3:grok"]),
    true,
  );
}

process.env.OPENBOT_PROVIDER_SIGN_IN_WAITS_DISABLED = "1";
record("disabled-env:note-fallback", providerSignInNoteNative(null, "claude") === undefined, false);
record(
  "disabled-env:clear-fallback",
  providerSignInClearNative([{ agentId: "a1", available: true }], () => true) === undefined,
  false,
);

{
  const waits = new ProviderSignInWaits(() => true);
  const events: string[] = [];
  waits.on("signInWait", (wait) => {
    events.push(`${wait.agentId}:${wait.provider}`);
  });
  waits.note("agent-1", "claude");
  waits.note("agent-1", "claude");
  record("wired:disabled-env-fallback", JSON.stringify(events) === JSON.stringify(["agent-1:claude"]), false);
}
delete process.env.OPENBOT_PROVIDER_SIGN_IN_WAITS_DISABLED;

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
  throw new Error(`${report.failed} provider sign-in waits case(s) differ. See ${join(outDir, "report.json")}`);
}
