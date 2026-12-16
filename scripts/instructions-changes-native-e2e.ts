import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationMessage } from "@openbot/contracts/ipc";
import {
  instructionsChangeMessage,
  namesInstructionFile,
  writesInstructionFile,
} from "../src/backend/agent/instructions-changes";
import {
  namesInstructionFileNative,
  undoableChangeNative,
  writesInstructionFileNative,
} from "../src/backend/agent/instructions-changes-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "instructions-changes-native-e2e");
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

const WS = "/ws";

interface WriteCase {
  readonly name: string;
  readonly line: string;
  readonly nativeExpected: boolean;
}

const writeCases: WriteCase[] = [
  { name: "redirect-single", line: "echo hi > AGENTS.md", nativeExpected: true },
  { name: "redirect-append", line: "echo hi >> CLAUDE.md", nativeExpected: true },
  { name: "redirect-other", line: "echo hi > notes.txt", nativeExpected: true },
  { name: "redirect-quoted", line: 'echo hi > "AGENTS.md"', nativeExpected: true },
  { name: "redirect-absolute", line: "cat x > /ws/AGENTS.md", nativeExpected: true },
  { name: "redirect-dotdot", line: "echo x > sub/../AGENTS.md", nativeExpected: true },
  { name: "sed-in-place", line: "sed -i s/a/b/ AGENTS.md", nativeExpected: true },
  { name: "sed-no-in-place", line: "sed s/a/b/ AGENTS.md", nativeExpected: true },
  { name: "perl-in-place", line: "perl -i -pe s/a/b/ CLAUDE.md", nativeExpected: true },
  { name: "tee-pipe", line: "echo hi | tee AGENTS.md", nativeExpected: true },
  { name: "set-content", line: "Set-Content AGENTS.md hi", nativeExpected: true },
  { name: "mv-to-instruction", line: "mv old.txt AGENTS.md", nativeExpected: true },
  { name: "cp-from-instruction", line: "cp AGENTS.md copy.txt", nativeExpected: true },
  { name: "chained-commands", line: "echo a > notes.txt && echo b > AGENTS.md", nativeExpected: true },
  { name: "unrelated-command", line: "ls -la", nativeExpected: true },
  { name: "cat-read", line: "cat AGENTS.md", nativeExpected: true },
  { name: "echo-mention", line: "echo AGENTS.md", nativeExpected: true },
  { name: "nonascii-fallback", line: "echo café > AGENTS.md", nativeExpected: false },
];

for (const entry of writeCases) {
  process.env.OPENBOT_INSTRUCTIONS_CHANGES_DISABLED = "1";
  const expected = writesInstructionFile(entry.line, WS);
  delete process.env.OPENBOT_INSTRUCTIONS_CHANGES_DISABLED;
  const native = writesInstructionFileNative(entry.line, WS);
  record(
    `write:${entry.name}`,
    writesInstructionFile(entry.line, WS) === expected &&
      (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

interface NameCase {
  readonly name: string;
  readonly path: string;
  readonly nativeExpected: boolean;
}

const nameCases: NameCase[] = [
  { name: "agents-path", path: "/ws/AGENTS.md", nativeExpected: true },
  { name: "agents-lowercase", path: "agents.md", nativeExpected: true },
  { name: "claude-name", path: "CLAUDE.md", nativeExpected: true },
  { name: "readme", path: "/ws/README.md", nativeExpected: true },
  { name: "trailing-slash", path: "/ws/AGENTS.md/", nativeExpected: true },
  { name: "nonascii-fallback", path: "/ws/café.md", nativeExpected: false },
];

for (const entry of nameCases) {
  process.env.OPENBOT_INSTRUCTIONS_CHANGES_DISABLED = "1";
  const expected = namesInstructionFile(entry.path);
  delete process.env.OPENBOT_INSTRUCTIONS_CHANGES_DISABLED;
  const native = namesInstructionFileNative(entry.path);
  record(
    `name:${entry.name}`,
    namesInstructionFile(entry.path) === expected &&
      (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

function stripCreatedAt(message: ConversationMessage): string {
  const { createdAt, ...rest } = message;
  void createdAt;
  return JSON.stringify(rest);
}

interface ChangeCase {
  readonly name: string;
  readonly before: string;
  readonly after: string;
  readonly undoable: boolean;
}

const changeCases: ChangeCase[] = [
  { name: "short-change", before: "old", after: "new", undoable: true },
  { name: "exactly-at-limit", before: "x".repeat(32_000), after: "y".repeat(32_000), undoable: true },
  { name: "before-over-limit", before: "x".repeat(32_001), after: "new", undoable: false },
  { name: "after-over-limit", before: "old", after: "y".repeat(32_001), undoable: false },
];

for (const entry of changeCases) {
  process.env.OPENBOT_INSTRUCTIONS_CHANGES_DISABLED = "1";
  const expected = instructionsChangeMessage("turn-1", { before: entry.before, after: entry.after });
  delete process.env.OPENBOT_INSTRUCTIONS_CHANGES_DISABLED;
  const native = undoableChangeNative(entry.before, entry.after);
  const wired = instructionsChangeMessage("turn-1", { before: entry.before, after: entry.after });
  record(
    `change:${entry.name}`,
    stripCreatedAt(wired) === stripCreatedAt(expected) &&
      "instructionsChange" in wired === entry.undoable &&
      native === entry.undoable,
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
  throw new Error(`${report.failed} instructions changes case(s) differ. See ${join(outDir, "report.json")}`);
}
