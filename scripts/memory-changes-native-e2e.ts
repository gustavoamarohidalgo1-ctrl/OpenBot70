import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationMemoryChange, ConversationMessage } from "@openbot/contracts/ipc";
import { memoryChangesMessage } from "../src/backend/agent/memory-changes-message";
import { memoryChangesNative } from "../src/backend/agent/memory-changes-message-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "memory-changes-native-e2e");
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

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function stripCreatedAt(message: ConversationMessage | null): string {
  if (message === null) return "null";
  const { createdAt, ...rest } = message;
  return JSON.stringify(rest);
}

function createdAtOk(message: ConversationMessage | null): boolean {
  return message === null || (typeof message.createdAt === "string" && !Number.isNaN(Date.parse(message.createdAt)));
}

const identity = (text: string): string => text;
const maskSecret = (text: string): string => text.replaceAll("SECRET", "***");
const asciiOnly = (text: string): string =>
  Array.from(text)
    .filter((character) => (character.codePointAt(0) ?? 0x110000) <= 0x7f)
    .join("");

function change(
  memoryId: string,
  action: ConversationMemoryChange["action"],
  text: string,
  previousText?: string,
): ConversationMemoryChange {
  return previousText === undefined ? { memoryId, action, text } : { memoryId, action, text, previousText };
}

interface MemoryCase {
  readonly name: string;
  readonly changes: ConversationMemoryChange[];
  readonly redact: (text: string) => string;
  readonly nativeExpected: boolean;
}

const manyChanges: ConversationMemoryChange[] = [];
for (let index = 0; index < 60; index += 1) {
  const actions: ConversationMemoryChange["action"][] = ["saved", "updated", "forgotten", "notChanged"];
  manyChanges.push(change(`mem-${index}`, actions[index % actions.length] ?? "saved", `memory text ${index}`));
}

const cases: MemoryCase[] = [
  { name: "empty", changes: [], redact: identity, nativeExpected: true },
  { name: "saved-single", changes: [change("m1", "saved", "first memory")], redact: identity, nativeExpected: true },
  {
    name: "updated-with-previous",
    changes: [change("m1", "updated", "new text", "old text")],
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "forgotten-with-previous",
    changes: [change("m1", "forgotten", "gone", "present before")],
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "notchanged-only",
    changes: [change("m1", "notChanged", "same text", "same text")],
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "mixed-actions",
    changes: [
      change("m1", "saved", "one"),
      change("m2", "updated", "two", "two old"),
      change("m3", "forgotten", "three", "three old"),
      change("m4", "notChanged", "four", "four"),
      change("m5", "saved", "five"),
    ],
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "explicit-undefined-previous",
    changes: [{ memoryId: "m1", action: "saved", text: "one", previousText: undefined }],
    redact: identity,
    nativeExpected: true,
  },
  { name: "over-limit-slice", changes: manyChanges, redact: identity, nativeExpected: true },
  {
    name: "text-truncation",
    changes: [change("m1", "saved", "x".repeat(600), "y".repeat(600))],
    redact: identity,
    nativeExpected: true,
  },
  {
    name: "redact-applied",
    changes: [change("m1", "saved", "the SECRET value", "old SECRET")],
    redact: maskSecret,
    nativeExpected: true,
  },
  {
    name: "redact-to-ascii",
    changes: [change("m1", "saved", "café memory")],
    redact: asciiOnly,
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    changes: [change("m1", "saved", "café memory")],
    redact: identity,
    nativeExpected: false,
  },
];

for (const entry of cases) {
  process.env.OPENBOT_MEMORY_CHANGES_DISABLED = "1";
  const expected = memoryChangesMessage("turn-1", entry.changes, entry.redact);
  delete process.env.OPENBOT_MEMORY_CHANGES_DISABLED;
  const native = memoryChangesNative(entry.changes, entry.redact);
  const wired = memoryChangesMessage("turn-1", entry.changes, entry.redact);
  const decisionOk =
    entry.changes.length === 0
      ? native?.kind === "empty"
      : native?.kind === "message" &&
        same(native.memoryChanges, expected?.memoryChanges) &&
        same(wired?.memoryChanges, expected?.memoryChanges);
  record(
    entry.name,
    stripCreatedAt(wired) === stripCreatedAt(expected) &&
      createdAtOk(wired) &&
      createdAtOk(expected) &&
      (entry.nativeExpected ? decisionOk === true : native === undefined),
    native !== undefined,
  );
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
  throw new Error(`${report.failed} memory changes case(s) differ. See ${join(outDir, "report.json")}`);
}
