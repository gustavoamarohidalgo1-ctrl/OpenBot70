import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  encodedAfterProvider,
  isEncodedModelOf,
  providerModelValue,
  providerModelValueAfterProvider,
} from "../src/backend/encoded-model-id";
import { operations as encodedModelIdOps } from "../src/backend/encoded-model-id-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "encoded-model-id-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_ENCODED_MODEL_ID_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_ENCODED_MODEL_ID_DISABLED;
  const native = run();
  process.env.OPENBOT_ENCODED_MODEL_ID_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_ENCODED_MODEL_ID_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

function enc(value: string): string {
  return `b64:${Buffer.from(value, "utf8").toString("base64url")}`;
}

const providerValueCases: readonly string[] = [
  "gpt-5",
  enc("model/x"),
  enc("café ☕"),
  "b64:ab!c d",
  "b64:",
  "b64:__4",
  "plain/model",
  enc(""),
  enc("a+b/c=d"),
];
for (const [index, model] of providerValueCases.entries()) {
  compare(`provider-value-${index}`, () => providerModelValue(model));
}

const encodedAfterCases: readonly string[] = [
  "openai/gpt-5",
  "openai/gpt 5",
  "gpt-5",
  "gpt 5",
  "b64:xyz",
  "a/b/c",
  `p/${"x".repeat(200)}`,
  "openai/gpt-5[1m]",
  "",
  "/leading",
  "trailing/",
  "weird-chars_ok.name:1",
];
for (const [index, id] of encodedAfterCases.entries()) {
  compare(`encoded-after-${index}`, () => encodedAfterProvider(id));
}

const afterProviderCases: readonly string[] = [
  `openai/${enc("gpt 5")}`,
  "openai/plain",
  "noslash",
  enc("whole"),
  `openai/${enc("café")}`,
  "a/b/c",
];
for (const [index, model] of afterProviderCases.entries()) {
  compare(`provider-after-${index}`, () => providerModelValueAfterProvider(model));
}

const isOfCases: Array<{ readonly id: string; readonly value: string }> = [
  { id: `openai/${enc("gpt-5")}`, value: "openai/gpt-5" },
  { id: `openai/${enc("gpt-5")}`, value: "openai/gpt-4" },
  { id: "openai/gpt-5", value: "openai/gpt-5" },
  { id: enc("gpt-5"), value: "gpt-5" },
  { id: `a/b/${enc("x y")}`, value: "a/b/x y" },
  { id: `other/${enc("gpt-5")}`, value: "openai/gpt-5" },
];
for (const [index, entry] of isOfCases.entries()) {
  compare(`is-encoded-of-${index}`, () => isEncodedModelOf(entry.id, entry.value));
}

delete process.env.OPENBOT_ENCODED_MODEL_ID_DISABLED;
results.push({
  name: "direct-encoded-id",
  pass:
    encodedModelIdOps.encodedModelIdNative("openai/", "gpt-5") === "openai/gpt-5" &&
    encodedModelIdOps.encodedModelIdNative("openai/", "gpt 5") === `openai/${enc("gpt 5")}` &&
    encodedModelIdOps.encodedModelIdNative("", "b64:already") === enc("b64:already"),
});
results.push({
  name: "direct-provider-value",
  pass:
    encodedModelIdOps.providerModelValueNative(enc("model/x")) === "model/x" &&
    encodedModelIdOps.providerModelValueNative("plain") === "plain",
});
results.push({
  name: "direct-invalid-utf8-fallback",
  pass: encodedModelIdOps.providerModelValueNative("b64:__4") === undefined,
});
results.push({
  name: "direct-is-of",
  pass:
    encodedModelIdOps.isEncodedModelOfNative(`openai/${enc("gpt 5")}`, "openai/gpt 5") === true &&
    encodedModelIdOps.isEncodedModelOfNative(`openai/${enc("gpt-5")}`, "openai/gpt-5") === false &&
    encodedModelIdOps.isEncodedModelOfNative("openai/gpt-5", "openai/gpt-5") === false,
});
process.env.OPENBOT_ENCODED_MODEL_ID_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass:
    encodedModelIdOps.encodedModelIdNative("openai/", "gpt-5") === undefined &&
    encodedModelIdOps.providerModelValueNative("gpt-5") === undefined &&
    encodedModelIdOps.isEncodedModelOfNative("openai/gpt-5", "openai/gpt-5") === undefined,
});
delete process.env.OPENBOT_ENCODED_MODEL_ID_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} encoded-model-id case(s) differ. See ${join(outDir, "report.json")}`);
}
