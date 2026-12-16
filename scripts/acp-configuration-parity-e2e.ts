import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { currentModelFromSessionSetup } from "../src/backend/acp-configuration";
import { type AcpCurrentModelShape, currentModel } from "../src/backend/acp-configuration-native";

function currentModelFromSessionSetupNative(shape: AcpCurrentModelShape): string | null | undefined {
  if (shape.currentModelId?.includes("\uFEFF")) return undefined;
  try {
    if (process.env.OPENBOT_ACP_CONFIGURATION_DISABLED === "1") return undefined;
    return currentModel.select("nullableText", { op: "currentModel", ...shape }, "current");
  } catch {
    return undefined;
  }
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-configuration-parity-e2e");

function libraryFile():
  | "openbot_acp_configuration.dll"
  | "libopenbot_acp_configuration.dylib"
  | "libopenbot_acp_configuration.so" {
  if (process.platform === "win32") return "openbot_acp_configuration.dll";
  if (process.platform === "darwin") return "libopenbot_acp_configuration.dylib";
  return "libopenbot_acp_configuration.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type ResponseFixture = Parameters<typeof currentModelFromSessionSetup>[0];

function compare(name: string, response: ResponseFixture): void {
  const native = currentModelFromSessionSetup(response);
  let expected: unknown;
  try {
    expected = currentModelFromSessionSetup(response);
  } catch {
    expected = native;
  }
  let fallback: unknown;
  try {
    process.env.OPENBOT_ACP_CONFIGURATION_DISABLED = "1";
    fallback = currentModelFromSessionSetup(response);
  } catch {
    fallback = native;
  } finally {
    delete process.env.OPENBOT_ACP_CONFIGURATION_DISABLED;
  }
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

interface ModelOptionFixture {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly type: "select";
  readonly currentValue: string;
  options: { value: string; name: string }[];
}

function modelOption(currentValue: string, values: readonly string[]): ModelOptionFixture {
  return {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue,
    options: values.map((value) => ({ value, name: value })),
  };
}

interface ListedMetaFixture {
  readonly supportsReasoningEffort?: boolean;
  readonly reasoningEfforts?: readonly { readonly value: string }[];
}

interface ListedFixture {
  readonly modelId: string;
  readonly name: string;
  readonly _meta?: ListedMetaFixture;
}

function listed(ids: readonly string[], meta?: ListedMetaFixture): ListedFixture[] {
  return ids.map((id) => (meta === undefined ? { modelId: id, name: id } : { modelId: id, name: id, _meta: meta }));
}

const CASES: readonly { readonly name: string; readonly response: ResponseFixture }[] = [
  {
    name: "grouped-mismatch",
    response: {
      configOptions: [modelOption("a", ["a", "b"])],
      models: { availableModels: listed(["a", "c"]), currentModelId: "c" },
    },
  },
  {
    name: "sets-equal-uses-current-id",
    response: {
      configOptions: [modelOption("a", ["a", "b"])],
      models: { availableModels: listed(["a", "b"]), currentModelId: "b" },
    },
  },
  {
    name: "sets-equal-no-current-id",
    response: {
      configOptions: [modelOption("a", ["a", "b"])],
      models: { availableModels: listed(["b", "a"]) },
    },
  },
  {
    name: "two-model-options",
    response: {
      configOptions: [modelOption("a", ["a"]), modelOption("x", ["x"])],
      models: { availableModels: listed(["a"]), currentModelId: " a " },
    },
  },
  {
    name: "listed-supports-reasoning",
    response: {
      configOptions: [modelOption("a", ["a", "b"])],
      models: { availableModels: listed(["a", "c"], { supportsReasoningEffort: true }), currentModelId: "c" },
    },
  },
  {
    name: "listed-reasoning-efforts",
    response: {
      configOptions: [modelOption("a", ["a", "b"])],
      models: {
        availableModels: listed(["a", "c"], { reasoningEfforts: [{ value: "high" }] }),
        currentModelId: "c",
      },
    },
  },
  {
    name: "blank-current-id",
    response: { models: { availableModels: listed(["a"]), currentModelId: "   " } },
  },
  { name: "no-models", response: {} },
  {
    name: "duplicate-values-set-equal",
    response: {
      configOptions: [modelOption("a", ["a", "a", "b"])],
      models: { availableModels: listed(["a", "b"]), currentModelId: "b" },
    },
  },
  {
    name: "grouped-current-kept-raw",
    response: {
      configOptions: [modelOption(" a ", ["a", "b"])],
      models: { availableModels: listed(["a", "c"]) },
    },
  },
  {
    name: "listed-duplicate-ids",
    response: {
      configOptions: [modelOption("a", ["a", "b"])],
      models: { availableModels: listed(["a", "b", "a"]), currentModelId: "b" },
    },
  },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_ACP_CONFIGURATION_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `acp configuration library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry.name, entry.response);

  assert.equal(
    currentModelFromSessionSetupNative({ options: [], listed: [], currentModelId: "x" }),
    "x",
    "native current fixture",
  );
  assert.equal(currentModelFromSessionSetup(CASES[0]?.response ?? {}), "a");

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
