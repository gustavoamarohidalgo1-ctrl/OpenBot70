import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { baseUrl } from "../src/backend/provider-api-key-checks";
import { apiKeyBaseUrlNative, apiKeyCheckOutcomeNative } from "../src/backend/provider-api-key-checks-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-api-key-checks-native-e2e");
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

interface UrlCase {
  readonly name: string;
  readonly variableValue: string | undefined;
  readonly envValue: string | undefined;
  readonly fallback: string;
  readonly nativeExpected: boolean;
}

const urlCases: UrlCase[] = [
  {
    name: "variable-wins",
    variableValue: " https://var.example.com/// ",
    envValue: "https://env.example.com",
    fallback: "https://fallback.example.com",
    nativeExpected: true,
  },
  {
    name: "blank-variable-env-wins",
    variableValue: "   ",
    envValue: " https://env.example.com// ",
    fallback: "https://fallback.example.com",
    nativeExpected: true,
  },
  {
    name: "both-blank-fallback",
    variableValue: "",
    envValue: " ",
    fallback: "https://fallback.example.com///",
    nativeExpected: true,
  },
  {
    name: "both-missing-fallback",
    variableValue: undefined,
    envValue: undefined,
    fallback: "https://fallback.example.com",
    nativeExpected: true,
  },
  {
    name: "empty-everything",
    variableValue: undefined,
    envValue: undefined,
    fallback: "",
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    variableValue: "https://café.example.com",
    envValue: undefined,
    fallback: "https://fallback.example.com",
    nativeExpected: false,
  },
];

const ENV_NAME = "OPENBOT_TEST_KEY_CHECK_BASE_URL";
const savedEnv = process.env[ENV_NAME];

for (const entry of urlCases) {
  const variables: Record<string, string> = {};
  if (entry.variableValue !== undefined) variables[ENV_NAME] = entry.variableValue;
  if (entry.envValue === undefined) delete process.env[ENV_NAME];
  else process.env[ENV_NAME] = entry.envValue;
  process.env.OPENBOT_PROVIDER_KEY_CHECKS_DISABLED = "1";
  const expected = baseUrl(variables, ENV_NAME, entry.fallback);
  delete process.env.OPENBOT_PROVIDER_KEY_CHECKS_DISABLED;
  const native = apiKeyBaseUrlNative(entry.variableValue, entry.envValue, entry.fallback);
  record(
    `url:${entry.name}`,
    baseUrl(variables, ENV_NAME, entry.fallback) === expected &&
      (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
}

if (savedEnv === undefined) delete process.env[ENV_NAME];
else process.env[ENV_NAME] = savedEnv;

interface OutcomeCase {
  readonly name: string;
  readonly ok: boolean;
  readonly status: number;
  readonly refused: readonly number[];
  readonly expected: "pass" | "refused" | "fail";
}

const outcomeCases: OutcomeCase[] = [
  { name: "ok-pass", ok: true, status: 200, refused: [401, 403], expected: "pass" },
  { name: "ok-any-status-pass", ok: true, status: 500, refused: [401], expected: "pass" },
  { name: "refused-401", ok: false, status: 401, refused: [401, 403], expected: "refused" },
  { name: "refused-403", ok: false, status: 403, refused: [401, 403], expected: "refused" },
  { name: "anthropic-400-fail", ok: false, status: 400, refused: [401, 403], expected: "fail" },
  { name: "gemini-400-refused", ok: false, status: 400, refused: [400, 401, 403], expected: "refused" },
  { name: "server-error-fail", ok: false, status: 500, refused: [401, 403], expected: "fail" },
];

for (const entry of outcomeCases) {
  const native = apiKeyCheckOutcomeNative(entry.ok, entry.status, new Set(entry.refused));
  record(`outcome:${entry.name}`, native === entry.expected, native !== undefined);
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
  throw new Error(`${report.failed} provider key check case(s) differ. See ${join(outDir, "report.json")}`);
}
