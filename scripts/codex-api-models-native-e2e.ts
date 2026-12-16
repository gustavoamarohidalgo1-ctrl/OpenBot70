import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { codexApiModelIds, savedKeyIn } from "../src/backend/agent/codex-api-models";
import { codexApiModelIdsNative, savedKeyInNative } from "../src/backend/agent/codex-api-models-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "codex-api-models-native-e2e");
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

interface ListCase {
  readonly name: string;
  readonly response: unknown;
  readonly nativeExpected: boolean;
}

function data(ids: unknown[]): { data: Array<{ id: unknown }> } {
  return { data: ids.map((id) => ({ id })) };
}

const manyIds: string[] = [];
for (let index = 0; index < 250; index += 1) manyIds.push(`gpt-model-${index}`);

const listCases: ListCase[] = [
  {
    name: "mixed-families",
    response: data(["gpt-5", "codex-mini", "o3-mini", "claude-sonnet", "gpt-4o"]),
    nativeExpected: true,
  },
  {
    name: "kind-exclusions",
    response: data(["gpt-embedding-1", "gpt-tts", "gpt-audio", "gpt-image-1", "gpt-search", "gpt-5"]),
    nativeExpected: true,
  },
  {
    name: "dated-snapshots",
    response: data(["gpt-5-2026-01-01", "gpt-5-2026", "gpt-5-20261", "gpt-5"]),
    nativeExpected: true,
  },
  {
    name: "retired-families",
    response: data(["gpt-3.5-turbo", "gpt-4", "gpt-4.5", "gpt-4-turbo", "gpt-40"]),
    nativeExpected: true,
  },
  { name: "gpt4-reasoning-flag", response: data(["gpt-40", "gpt-5", "codex-1"]), nativeExpected: true },
  { name: "duplicates-removed", response: data(["gpt-5", "gpt-5", "gpt-6", "gpt-5"]), nativeExpected: true },
  {
    name: "trim-and-junk",
    response: { data: [{ id: "  gpt-5  " }, { id: 42 }, {}, "junk", { id: "" }, { id: "gpt-5" }] },
    nativeExpected: true,
  },
  { name: "invalid-model-ids", response: data(["gpt 5", "-gpt-5", "gpt-5!", "g".repeat(200)]), nativeExpected: true },
  { name: "limit-slice", response: data(manyIds), nativeExpected: true },
  { name: "no-data", response: {}, nativeExpected: true },
  { name: "data-not-array", response: { data: "x" }, nativeExpected: true },
  { name: "null-response", response: null, nativeExpected: true },
  { name: "nonascii-fallback", response: data(["gpt-café", "gpt-5"]), nativeExpected: false },
];

for (const entry of listCases) {
  process.env.OPENBOT_CODEX_API_MODELS_DISABLED = "1";
  const expected = codexApiModelIds(entry.response);
  delete process.env.OPENBOT_CODEX_API_MODELS_DISABLED;
  const native = codexApiModelIdsNative(entry.response, 200);
  record(
    `list:${entry.name}`,
    same(codexApiModelIds(entry.response), expected) &&
      (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

interface KeyCase {
  readonly name: string;
  readonly text: string;
  readonly nativeExpected: boolean;
}

const keyCases: KeyCase[] = [
  { name: "key-present", text: '{"OPENAI_API_KEY":" sk-abc123 "}', nativeExpected: true },
  { name: "key-blank", text: '{"OPENAI_API_KEY":"   "}', nativeExpected: true },
  { name: "key-missing", text: '{"OTHER":"x"}', nativeExpected: true },
  { name: "key-nonstring", text: '{"OPENAI_API_KEY":42}', nativeExpected: true },
  { name: "malformed-json", text: "{no-json", nativeExpected: true },
  { name: "array-top", text: '["sk-abc"]', nativeExpected: true },
  { name: "string-top", text: '"sk-abc"', nativeExpected: true },
  { name: "empty-text", text: "", nativeExpected: true },
  { name: "nonascii-key-fallback", text: '{"OPENAI_API_KEY":"sk-café"}', nativeExpected: false },
];

for (const entry of keyCases) {
  process.env.OPENBOT_CODEX_API_MODELS_DISABLED = "1";
  const expected = savedKeyIn(entry.text);
  delete process.env.OPENBOT_CODEX_API_MODELS_DISABLED;
  const native = savedKeyInNative(entry.text);
  record(
    `key:${entry.name}`,
    savedKeyIn(entry.text) === expected && (entry.nativeExpected ? native === expected : native === undefined),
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
  throw new Error(`${report.failed} codex api model case(s) differ. See ${join(outDir, "report.json")}`);
}
