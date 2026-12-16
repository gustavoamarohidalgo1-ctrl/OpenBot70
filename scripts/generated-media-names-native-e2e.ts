import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as generatedMediaNamesOps } from "../src/backend/agent/generated-media-names-native";
import { generatedImageNameDecision, generatedVideoNameDecision } from "../src/backend/agent/image-generation";

const outDir = join(import.meta.dir, "..", ".openbot-build", "generated-media-names-native-e2e");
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
  process.env.OPENBOT_GENERATED_MEDIA_NAMES_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_GENERATED_MEDIA_NAMES_DISABLED;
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
    name: "image-jpeg",
    run: () => generatedImageNameDecision("/tmp/Photo.JPEG"),
    native: () => generatedMediaNamesOps.generatedImageNameAllNative("/tmp/Photo.JPEG"),
  },
  {
    name: "image-fallback-png",
    run: () => generatedImageNameDecision("/tmp/noext"),
    native: () => generatedMediaNamesOps.generatedImageNameAllNative("/tmp/noext"),
  },
  {
    name: "video-words",
    run: () => generatedVideoNameDecision("/tmp/clip.mov", "My Happy Dog Runs Fast Today Now"),
    native: () =>
      generatedMediaNamesOps.generatedVideoNameAllNative("/tmp/clip.mov", "My Happy Dog Runs Fast Today Now"),
  },
  {
    name: "video-empty-prompt",
    run: () => generatedVideoNameDecision("/tmp/clip.webm", ""),
    native: () => generatedMediaNamesOps.generatedVideoNameAllNative("/tmp/clip.webm", ""),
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
  throw new Error(
    `${report.failed} generated-media-names-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
