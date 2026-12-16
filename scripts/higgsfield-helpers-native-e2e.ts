import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  WORKFLOW_MEDIA_CATALOG_DURATIONS_MAX,
  WORKFLOW_MEDIA_INPUTS,
  WORKFLOW_MEDIA_OPTION_TEXT_MAX,
  WORKFLOW_MEDIA_OPTION_VALUES_MAX,
  type WorkflowMediaInput,
  type WorkflowMediaMode,
  type WorkflowMediaOption,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { nativeAdapter, nativeDocument } from "../src/backend/native-request";
import type { HiggsfieldPlan } from "../src/backend/workflows/higgsfield-catalog";
import { textLimit } from "../src/backend/workflows/higgsfield-catalog";
import { operations as higgsfieldCatalogOps } from "../src/backend/workflows/higgsfield-catalog-native";
import { operations as nativeValues } from "../src/backend/workflows/higgsfield-values-native";

const callNative15 = nativeAdapter("workflows/mode-inputs", () =>
  resolve(import.meta.dirname, "../native/target/release"),
);
const { chosenModesAllNative } = callNative15.api;

function roleTexts(description: string): Map<string, string> {
  const parsed = higgsfieldCatalogOps.roleTextsNative.document<DynamicRecord>("object", description);
  if (!parsed) throw new Error("Native operation is unavailable.");
  const texts = new Map<string, string>();
  for (const [key, value] of Object.entries(parsed)) if (isString(value)) texts.set(key, value);
  return texts;
}
function chosenModesDecision(
  options: readonly string[],
  takes: readonly string[],
): { value: string; inputs: WorkflowMediaInput[] }[] {
  const native = chosenModesAllNative.from(
    options,
    takes,
    WORKFLOW_MEDIA_INPUTS,
    WORKFLOW_MEDIA_OPTION_TEXT_MAX,
    WORKFLOW_MEDIA_OPTION_VALUES_MAX,
  );
  if (native !== undefined) {
    const parsed: { value: string; inputs: WorkflowMediaInput[] }[] = JSON.parse(JSON.stringify(native));
    return parsed;
  }
  throw new Error("Native operation is unavailable.");
}
const strings = (value: unknown): string[] => {
  const native = nativeValues.higgsStringsNative(value);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
};

function chosenModes(parameter: DynamicRecord | undefined, takes: ReadonlySet<WorkflowMediaInput>) {
  const native = higgsfieldCatalogOps.chosenModesNative.document<WorkflowMediaMode[]>(
    "array",
    parameter ?? null,
    [...takes],
    WORKFLOW_MEDIA_INPUTS,
  );
  if (native !== undefined) return native;
  return chosenModesDecision(strings(parameter?.options), [...takes]);
}

function modeInputs(value: string, takes: ReadonlySet<WorkflowMediaInput>): WorkflowMediaInput[] | null {
  const native = higgsfieldCatalogOps.modeInputsNative.document<WorkflowMediaInput[]>(
    "array",
    value,
    [...takes],
    WORKFLOW_MEDIA_INPUTS,
  );
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function modeChoice(parameter: DynamicRecord | undefined): HiggsfieldPlan["mode"] | null {
  const native = higgsfieldCatalogOps.modeChoiceNative.document<HiggsfieldPlan["mode"]>("json", parameter ?? null);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function resolutionChoiceDecision(
  parameters: readonly DynamicRecord[],
): { param: string; values: Record<string, string>; shown: string[] } | null {
  const native = nativeValues.resolutionChoiceAllNative(parameters);
  if (native === null) return null;
  if (native) {
    const parsed: { param: string; values: Record<string, string>; shown: string[] } = JSON.parse(
      JSON.stringify(native),
    );
    return parsed;
  }
  return null;
}

function resolutionChoice(parameters: readonly DynamicRecord[]) {
  const native = higgsfieldCatalogOps.resolutionChoiceNative.document<ReturnType<typeof resolutionChoiceDecision>>(
    "json",
    parameters,
  );
  if (native !== undefined) return native;
  return resolutionChoiceDecision(parameters);
}

function idName(id: string): string {
  const native = higgsfieldCatalogOps.idNameNative(id);
  if (native !== undefined) return native;
  return id;
}

function optionChoices(
  parameters: readonly DynamicRecord[],
  reserved: ReadonlySet<string>,
  first: { option: WorkflowMediaOption; sent: Record<string, string> } | null,
): {
  options: WorkflowMediaOption[];
  sent: Record<string, Record<string, string | boolean>>;
  defaults: Record<string, string> | undefined;
} {
  const native = nativeDocument<{
    options: WorkflowMediaOption[];
    sent: Record<string, Record<string, string | boolean>>;
    defaults: Record<string, string> | undefined;
  }>("json", higgsfieldCatalogOps.optionChoicesNative({ parameters, reserved: [...reserved], first }));
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function videoDurations(item: DynamicRecord, duration: DynamicRecord | undefined): number[] {
  const native = higgsfieldCatalogOps.videoDurationsNative.document<number[]>("array", item, duration ?? null);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function catalogDurations(all: readonly number[]): number[] {
  const native = higgsfieldCatalogOps.catalogDurationsNative.document<number[]>(
    "array",
    all,
    WORKFLOW_MEDIA_CATALOG_DURATIONS_MAX,
  );
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "higgsfield-helpers-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

function mapToRecord(map: Map<string, string>): Record<string, string> {
  return Object.fromEntries(map);
}

const results: CaseResult[] = [];

push(
  results,
  "role-texts",
  parsed(higgsfieldCatalogOps.roleTextsNative("Media roles: plain text without separators")),
  mapToRecord(roleTexts("Media roles: plain text without separators")),
);
const limitNative = higgsfieldCatalogOps.textLimitNative("at most 4 images");
push(
  results,
  "text-limit",
  limitNative === undefined || limitNative === null ? limitNative : Number(limitNative),
  textLimit("at most 4 images"),
);
push(results, "text-limit-null", higgsfieldCatalogOps.textLimitNative(undefined), textLimit(undefined));
push(
  results,
  "catalog-durations",
  parsed(higgsfieldCatalogOps.catalogDurationsNative([5, 1, 10, 5, 3], 64)),
  catalogDurations([5, 1, 10, 5, 3]),
);
push(
  results,
  "video-durations-options",
  parsed(higgsfieldCatalogOps.videoDurationsNative({ durations: [9] }, { options: [4, 6, 8] })),
  videoDurations({ durations: [9] }, { options: [4, 6, 8] }),
);
push(
  results,
  "video-durations-span",
  parsed(higgsfieldCatalogOps.videoDurationsNative({ durations: [] }, { description: "Between (3 - 7) seconds" })),
  videoDurations({ durations: [] }, { description: "Between (3 - 7) seconds" }),
);
push(
  results,
  "video-durations-range",
  parsed(higgsfieldCatalogOps.videoDurationsNative({ duration_range: { min: 2, max: 5 } }, null)),
  videoDurations({ duration_range: { min: 2, max: 5 } }, undefined),
);
push(results, "id-name", higgsfieldCatalogOps.idNameNative("my_model_v2_final-3"), idName("my_model_v2_final-3"));

const parameters = [
  { name: "resolution", options: ["720p", "1080p"], default: "1080p" },
  { name: "quality", options: ["1k", "2k"], default: "2k" },
  { name: "style", options: ["auto", "cinematic", "anime"], default: "cinematic" },
  { name: "enhance", type: "boolean", default: true },
  { name: "seed", options: ["a", "b"] },
];
push(
  results,
  "resolution-choice",
  parsed(higgsfieldCatalogOps.resolutionChoiceNative(parameters)),
  resolutionChoice(parameters),
);
push(
  results,
  "option-choices",
  parsed(higgsfieldCatalogOps.optionChoicesNative({ parameters, reserved: [], first: null })),
  optionChoices(parameters, new Set(), null),
);

const modeParameter = { options: ["text-to-video", "image-to-video", "reference-to-video", "omni_reference"] };
push(results, "mode-choice", parsed(higgsfieldCatalogOps.modeChoiceNative(modeParameter)), modeChoice(modeParameter));
const takes = new Set(WORKFLOW_MEDIA_INPUTS);
push(
  results,
  "mode-inputs-omni",
  parsed(higgsfieldCatalogOps.modeInputsNative("omni_reference", [...takes], WORKFLOW_MEDIA_INPUTS)),
  modeInputs("omni_reference", takes),
);
push(
  results,
  "chosen-modes",
  parsed(higgsfieldCatalogOps.chosenModesNative(modeParameter, [...takes], WORKFLOW_MEDIA_INPUTS)),
  chosenModes(modeParameter, takes),
);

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
  throw new Error(`${report.failed} higgsfield helper case(s) differ. See ${join(outDir, "report.json")}`);
}
