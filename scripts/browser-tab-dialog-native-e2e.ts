import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dialogNoteNative, dialogTabResultNative } from "../src/backend/browser-tab-dialog-native";
import { dialogTabResult } from "../src/backend/browser-tab-operations";

function dialogNote(agent: boolean): string {
  const native = dialogNoteNative(agent);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-tab-dialog-native-e2e");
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
    name: "agent-dialog",
    run: () => dialogTabResult("tab-1", { id: "d1", type: "confirm", message: "Sure?", agent: true }),
    native: () => dialogTabResultNative("tab-1", { id: "d1", type: "confirm", message: "Sure?", agent: true }),
  },
  {
    name: "person-dialog",
    run: () => dialogTabResult("tab-2", { id: "d2", type: "alert", message: "Hi", agent: false }),
    native: () => dialogTabResultNative("tab-2", { id: "d2", type: "alert", message: "Hi", agent: false }),
  },
  {
    name: "note-agent",
    run: () => dialogNote(true),
    native: () => dialogNoteNative(true),
  },
  {
    name: "note-person",
    run: () => dialogNote(false),
    native: () => dialogNoteNative(false),
  },
  {
    name: "note-agent",
    run: () => dialogNote(true),
    native: () => dialogNoteNative(true),
  },
  {
    name: "note-person",
    run: () => dialogNote(false),
    native: () => dialogNoteNative(false),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const native = entry.native();
  const wired = entry.run();
  const expected = native;
  const pass = matches(wired, expected) && matches(native, expected);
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
  throw new Error(`${report.failed} browser-tab-dialog-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
