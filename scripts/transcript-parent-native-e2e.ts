import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { transcriptParentOfNative } from "../src/backend/transcript-parent-native";

function transcriptParentOf(
  uuid: string,
  records: readonly { complete: boolean; includes: boolean; uuid: string | null; parentUuid: string | null }[],
): string | null {
  const native = transcriptParentOfNative(uuid, records);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "transcript-parent-native-e2e");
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
  process.env.OPENBOT_TRANSCRIPT_PARENT_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_TRANSCRIPT_PARENT_DISABLED;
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
    name: "parent-found",
    run: () => transcriptParentOf("u2", [{ complete: true, includes: true, uuid: "u2", parentUuid: "u1" }]),
    native: () => transcriptParentOfNative("u2", [{ complete: true, includes: true, uuid: "u2", parentUuid: "u1" }]),
  },
  {
    name: "parent-skips-incomplete",
    run: () =>
      transcriptParentOf("u2", [
        { complete: false, includes: true, uuid: "u2", parentUuid: "bad" },
        { complete: true, includes: true, uuid: "u2", parentUuid: "good" },
      ]),
    native: () =>
      transcriptParentOfNative("u2", [
        { complete: false, includes: true, uuid: "u2", parentUuid: "bad" },
        { complete: true, includes: true, uuid: "u2", parentUuid: "good" },
      ]),
  },
  {
    name: "parent-missing",
    run: () => transcriptParentOf("u9", [{ complete: true, includes: false, uuid: "u2", parentUuid: "u1" }]),
    native: () => transcriptParentOfNative("u9", [{ complete: true, includes: false, uuid: "u2", parentUuid: "u1" }]),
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
  throw new Error(`${report.failed} transcript-parent-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
