import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { AGENT_REASONING_EFFORTS } from "@openbot/contracts/ipc";
import catalog from "../native/openbot-native/providers.json";
import { currentModelFromSessionSetup, modelsFromSessionSetup, sessionModels } from "../src/backend/acp-configuration";
import { callNative } from "../src/backend/acp-configuration-native";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { NativeRecord, Reply } from "../src/backend/native-protocol";
import { nativeStringFilter } from "../src/backend/native-request";
import { type AcpLaunchProvider, acpLaunch } from "../src/backend/provider-catalog";
import {
  BUILT_IN_PROVIDER_DRIVERS,
  NO_PROVIDER_CREDENTIALS,
  type ProviderClientContext,
} from "../src/backend/provider-drivers";

function sessionModelsNative(
  response: NativeRecord<"SessionSetupResponse", [SessionConfigOption]>,
  categories: readonly string[],
  option?: Extract<SessionConfigOption, { type: "select" }>,
) {
  return callNative.decode("acpSessionModels", {
    op: "sessionModels",
    response: { models: response.models },
    options: response.configOptions ?? [],
    validEfforts: AGENT_REASONING_EFFORTS,
    categories,
    option,
  });
}

type SessionSetupResponse = NativeRecord<"SessionSetupResponse", [SessionConfigOption]>;
type ModelOption = Extract<SessionConfigOption, { type: "select" }>;
const EFFORT_CATEGORIES: readonly string[] = ["thought_level"];
function isModelOption(option: SessionConfigOption): option is ModelOption {
  return option.type === "select" && option.category === "model";
}
function listsModelsWithoutEfforts(response: SessionSetupResponse, option: ModelOption): boolean {
  return sessionModels(response, EFFORT_CATEGORIES, option).withoutEfforts;
}

function groupedModelOption(response: SessionSetupResponse): ModelOption | null {
  return sessionModels(response).grouped ? (response.configOptions?.find(isModelOption) ?? null) : null;
}

const out = join(import.meta.dirname, "..", ".openbot-build", "acp-session-launch-parity-e2e");
mkdirSync(out, { recursive: true });
const cases: Array<{ name: string; pass: boolean }> = [];

type Select = Extract<SessionConfigOption, { type: "select" }>;
type Setup = Parameters<typeof sessionModels>[0];

function select(id: string, currentValue: string, values: string[]): Select {
  return {
    id,
    category: id,
    name: id,
    type: "select",
    currentValue,
    options: values.map((value) => ({ name: value, value })),
  };
}

function record(name: string, pass: boolean) {
  cases.push({ name, pass });
}

type ExpectedSetup = Reply<"acpSessionModels">;
function compare(
  name: string,
  setup: Setup,
  expected: ExpectedSetup,
  option?: Select,
  categories = ["thought_level"],
  selectorWithoutEfforts = expected.withoutEfforts,
) {
  process.env.OPENBOT_ACP_CONFIGURATION_DISABLED = "1";
  const disabled = sessionModelsNative(setup, categories);
  delete process.env.OPENBOT_ACP_CONFIGURATION_DISABLED;
  const raw = sessionModelsNative(setup, categories);
  record(`${name}/native`, disabled === undefined && raw !== undefined && isDeepStrictEqual(raw, expected));
  const models = expected.models.map((model) => ({
    ...model,
    reasoningEffortWireValues: new Map(Object.entries(model.reasoningEffortWireValues)),
  }));
  record(`${name}/models`, isDeepStrictEqual(modelsFromSessionSetup(setup, categories), models));
  record(`${name}/current`, currentModelFromSessionSetup(setup) === expected.currentModelId);
  const grouped = expected.grouped ? setup.configOptions?.find(isModelOption) : null;
  record(`${name}/grouped`, isDeepStrictEqual(groupedModelOption(setup), grouped));
  if (option) record(`${name}/selector`, listsModelsWithoutEfforts(setup, option) === selectorWithoutEfforts);
}

function expectedModel(
  id: string,
  overrides: Partial<ExpectedSetup["models"][number]> = {},
): ExpectedSetup["models"][number] {
  return {
    id,
    name: id,
    description: "Model discovered from ACP CLI through ACP.",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["medium"],
    reasoningEffortConfigurable: false,
    reasoningEffortWireValues: { medium: "medium" },
    usesModelReasoningEffort: null,
    ...overrides,
  };
}

const selected: ExpectedSetup = {
  models: [expectedModel("a"), expectedModel("b")],
  currentModelId: "b",
  listed: true,
  grouped: false,
  withoutEfforts: true,
};
const aliased: ExpectedSetup = {
  ...selected,
  models: ["a", "b"].map((id) =>
    expectedModel(id, {
      supportedReasoningEfforts: ["none", "medium", "high", "xhigh"],
      reasoningEffortConfigurable: true,
      reasoningEffortWireValues: { none: "Off", medium: "medium", high: "HIGH", xhigh: "extra-high" },
    }),
  ),
  withoutEfforts: false,
};

const model = select("model", "a", ["a", "b"]);
const efforts = select("thought_level", "medium", ["Off", "medium", "thinking", "HIGH", "extra-high"]);
const listed = { currentModelId: "  b  ", availableModels: [{ modelId: "a" }, { modelId: "b" }] };
const original = process.env.OPENBOT_ACP_CONFIGURATION_DISABLED;
try {
  compare("empty", {}, { models: [], currentModelId: null, listed: false, grouped: false, withoutEfforts: false });
  compare("explicit-only", { models: listed }, { ...selected, withoutEfforts: false }, model, ["thought_level"], true);
  compare(
    "configured-only",
    { configOptions: [model, efforts] },
    { ...aliased, currentModelId: null, listed: false },
    model,
  );
  compare("listed", { models: listed, configOptions: [model] }, selected, model);
  compare("aliases", { models: listed, configOptions: [model, efforts] }, aliased, model);
  compare(
    "duplicate-options",
    { models: listed, configOptions: [select("model", " a ", ["a", "b", "a"])] },
    selected,
    model,
  );
  compare(
    "missing-value",
    { models: listed, configOptions: [select("model", " x ", ["a", "x"])] },
    {
      models: [expectedModel("a"), expectedModel("x")],
      currentModelId: " x ",
      listed: false,
      grouped: true,
      withoutEfforts: false,
    },
    model,
    ["thought_level"],
    true,
  );
  compare(
    "multiple-selectors",
    { models: listed, configOptions: [model, select("model", "x", ["x"])] },
    selected,
    model,
  );
  compare(
    "category",
    { models: listed, configOptions: [model, select("thinking", "off", ["off", "on"])] },
    {
      ...selected,
      models: ["a", "b"].map((id) =>
        expectedModel(id, {
          defaultReasoningEffort: "none",
          supportedReasoningEfforts: ["none", "high"],
          reasoningEffortConfigurable: true,
          reasoningEffortWireValues: { none: "off", high: "on" },
        }),
      ),
    },
    model,
    ["thinking"],
  );
  compare(
    "metadata",
    {
      configOptions: [model, efforts],
      models: {
        currentModelId: "\uFEFFé😀\u3000",
        availableModels: [
          null,
          { modelId: " " },
          {
            modelId: " é😀 ",
            name: " É ",
            _meta: { reasoningEfforts: [{ value: "extra_high" }, { value: "off" }], reasoningEffort: "off" },
          },
          { modelId: "é😀", name: "Duplicate" },
          { modelId: "fast", _meta: { supportsReasoningEffort: false } },
          { modelId: "deep", _meta: { supportsReasoningEffort: true, reasoningEfforts: [] } },
        ],
      },
    },
    {
      ...aliased,
      currentModelId: "é😀",
      models: [
        expectedModel("é😀", {
          name: "É",
          defaultReasoningEffort: "none",
          supportedReasoningEfforts: ["xhigh", "none"],
          reasoningEffortConfigurable: true,
          reasoningEffortWireValues: { xhigh: "extra_high", none: "off" },
          usesModelReasoningEffort: true,
        }),
        expectedModel("fast", {
          usesModelReasoningEffort: false,
          reasoningEffortWireValues: { none: "Off", medium: "medium", high: "HIGH", xhigh: "extra-high" },
        }),
        expectedModel("deep", { ...aliased.models[0], id: "deep", name: "deep", usesModelReasoningEffort: true }),
      ],
    },
    model,
  );
} finally {
  if (original === undefined) delete process.env.OPENBOT_ACP_CONFIGURATION_DISABLED;
  else process.env.OPENBOT_ACP_CONFIGURATION_DISABLED = original;
}
const launches: Array<[AcpLaunchProvider, string[], Record<string, string>]> = [
  ["cursor", ["acp"], {}],
  ["cline", ["--acp"], { CLINE_SESSION_BACKEND_MODE: "local", CLINE_NO_AUTO_UPDATE: "1" }],
  ["kimi", ["acp"], { KIMI_CLI_NO_AUTO_UPDATE: "1" }],
  ["devin", ["acp"], {}],
  ["copilot", ["--acp", "--no-auto-update"], { COPILOT_AUTO_UPDATE: "false" }],
  ["mistral", [], { VIBE_ENABLE_TELEMETRY: "false", VIBE_EXPERIMENTAL_ENABLE_MODEL_CATALOG: "true" }],
  ["hermes", ["acp"], {}],
];
const checksum = createHash("sha256").update(JSON.stringify(catalog)).digest("hex");
const assemble = nativeStringFilter("openbot_native_provider_catalog_v1");
const request = (...args: string[]) => assemble(JSON.stringify([checksum, "acpLaunch", args]));
const previous = {
  OPENBOT_ACP_STATE: process.env.OPENBOT_ACP_STATE,
  OPENBOT_ACP_DAEMON: process.env.OPENBOT_ACP_DAEMON,
  OPENBOT_PROVIDER_CATALOG_DISABLED: process.env.OPENBOT_PROVIDER_CATALOG_DISABLED,
  KIMI_SHARE_DIR: process.env.KIMI_SHARE_DIR,
};
try {
  process.env.OPENBOT_ACP_STATE = "0";
  process.env.OPENBOT_ACP_DAEMON = "0";
  process.env.KIMI_SHARE_DIR = join(out, "kimi");
  record("invalid-provider", request("other", "agent") === null);
  record("invalid-role", request("cline", "admin") === null);
  record("invalid-arguments", request("cline", "agent", "other") === null);
  for (const [provider, argv, expectedEnv] of launches) {
    const driver = BUILT_IN_PROVIDER_DRIVERS.find((item) => item.id === provider);
    if (!driver?.createProfileClient) throw new Error(`Missing provider ${provider}.`);
    for (const role of ["agent", "profile"] as const) {
      const name = `${provider}/${role}`;
      const expected = {
        argv,
        ...(role === "profile" ? { profileGeneration: true } : {}),
        ...(provider === "cline" ? { encodesModelIds: "whole" } : {}),
        ...(provider === "devin" || provider === "copilot" ? { noModelsWhenSignedOut: true } : {}),
      };
      const raw = request(provider, role);
      record(`${name}/native`, !!raw && isDeepStrictEqual(JSON.parse(raw), expected));
      for (const mode of ["native", "fallback"]) {
        process.env.OPENBOT_PROVIDER_CATALOG_DISABLED = mode === "fallback" ? "1" : "0";
        record(`${name}/${mode}/plan`, isDeepStrictEqual(acpLaunch(provider, role), expected));
        const stopped = new Error("Stop before the provider process starts.");
        const cli = { executable: join(out, provider), version: "1.0.0" };
        let matched = false;
        const context: ProviderClientContext = {
          ...NO_PROVIDER_CREDENTIALS,
          agentEnvironment: () => ({ OPENBOT_TEST_AGENT_ONLY: "agent" }),
          accountEnvironment: { OPENBOT_TEST_ACCOUNT_ONLY: "cursor" },
          launchProcess: ({ command, args, env }) => {
            matched =
              command === cli.executable &&
              isDeepStrictEqual(args, argv) &&
              Object.entries(expectedEnv).every(([key, value]) => env[key] === value) &&
              env.OPENBOT_TEST_AGENT_ONLY === (role === "agent" ? "agent" : undefined) &&
              env.OPENBOT_TEST_ACCOUNT_ONLY === (provider === "cursor" ? "cursor" : undefined);
            throw stopped;
          },
        };
        const client =
          role === "agent" ? driver.createClient(cli, 1_000, context) : driver.createProfileClient(cli, 1_000, context);
        try {
          client.start();
        } catch (error) {
          if (error !== stopped) throw error;
        } finally {
          await runCauseEffect(client.stop());
        }
        record(`${name}/${mode}/driver`, matched);
      }
    }
  }
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
const summary = { total: cases.length, failed: cases.filter((row) => !row.pass).length };
writeFileSync(join(out, "report.json"), JSON.stringify({ ...summary, cases }, null, 2));
process.stdout.write(`${JSON.stringify(summary)}\n`);
if (summary.failed) throw new Error(`Provider parity failed. See ${join(out, "report.json")}.`);
