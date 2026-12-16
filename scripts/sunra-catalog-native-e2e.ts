import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isSunraModelList, sunraCatalogEntry, sunraFixedPlan } from "../src/backend/workflows/sunra-catalog";
import {
  isSunraModelListNative,
  sunraCatalogEntryNative,
  sunraFixedPlanNative,
} from "../src/backend/workflows/sunra-catalog-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "sunra-catalog-native-e2e");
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

const imageBase = {
  model_id: "nano-banana-2",
  type: "image",
  name: "Nano Banana 2",
  supported_aspect_ratios: ["16:9", "1:1", "bogus", "4:3"],
  capabilities: ["image-editing", "transparent-background"],
  supported_resolutions: ["1K", "2K", "4K"],
  default_resolution: "2K",
  max_ref_images: 8,
};

const videoBase = {
  model_id: "veo-3",
  type: "video",
  name: "Veo 3",
  supported_aspect_ratios: ["9:16"],
  capabilities: ["image-to-video", "reference-images", "end-frame"],
  supported_durations: [8, 4, 4, 12, 0, -1, 2.5, "x"],
  supported_resolutions: ["720p"],
  default_resolution: "720p",
  max_ref_images: 3,
};

const cases = [
  { name: "image-base", item: { ...imageBase }, nativeExpected: true },
  { name: "video-base", item: { ...videoBase }, nativeExpected: true },
  {
    name: "video-edits-no-start",
    item: { ...videoBase, capabilities: ["video-to-video"] },
    nativeExpected: true,
  },
  {
    name: "video-edits-with-start",
    item: { ...videoBase, capabilities: ["video-to-video", "image-to-video"] },
    nativeExpected: true,
  },
  { name: "invalid-id-space", item: { ...imageBase, model_id: "Bad Id!" }, nativeExpected: true },
  { name: "id-too-long", item: { ...imageBase, model_id: "a".repeat(121) }, nativeExpected: true },
  {
    name: "id-exact-120",
    item: {
      model_id: "b".repeat(120),
      type: "image",
      supported_aspect_ratios: ["1:1"],
    },
    nativeExpected: true,
  },
  { name: "unknown-type", item: { ...imageBase, type: "audio" }, nativeExpected: true },
  {
    name: "no-known-aspects",
    item: { ...imageBase, supported_aspect_ratios: ["2:1"] },
    nativeExpected: true,
  },
  {
    name: "image-no-capabilities",
    item: { ...imageBase, capabilities: [], supported_durations: [5, 10] },
    nativeExpected: true,
  },
  {
    name: "unset-references",
    item: { ...imageBase, max_ref_images: undefined },
    nativeExpected: false,
  },
  {
    name: "max-ref-string",
    item: { ...imageBase, max_ref_images: "9" },
    nativeExpected: true,
  },
  { name: "max-ref-fraction", item: { ...imageBase, max_ref_images: 2.5 }, nativeExpected: true },
  { name: "max-ref-negative", item: { ...imageBase, max_ref_images: -3 }, nativeExpected: true },
  { name: "name-blank", item: { ...imageBase, name: "   " }, nativeExpected: true },
  { name: "name-long", item: { ...imageBase, name: "n".repeat(200) }, nativeExpected: true },
  { name: "maker-openai", item: { ...imageBase, model_id: "gpt-image-1" }, nativeExpected: true },
  { name: "maker-flux", item: { ...imageBase, model_id: "flux-pro" }, nativeExpected: true },
  { name: "maker-kling", item: { ...imageBase, model_id: "kling-2" }, nativeExpected: true },
  { name: "maker-unknown", item: { ...imageBase, model_id: "zzz-model" }, nativeExpected: true },
  {
    name: "resolution-fallback-missing",
    item: { ...imageBase, default_resolution: "8K" },
    nativeExpected: true,
  },
  {
    name: "resolution-empty-fallback",
    item: { ...imageBase, supported_resolutions: ["", "1K"], default_resolution: undefined },
    nativeExpected: false,
  },
  {
    name: "resolution-long-dropped",
    item: { ...imageBase, supported_resolutions: ["1K", "this-resolution-is-too-long"], default_resolution: "1K" },
    nativeExpected: true,
  },
  {
    name: "resolutions-slice",
    item: {
      ...imageBase,
      supported_resolutions: Array.from({ length: 20 }, (_, index) => `r${index}`),
      default_resolution: "r19",
    },
    nativeExpected: true,
  },
  {
    name: "durations-subsample",
    item: {
      ...videoBase,
      supported_durations: Array.from({ length: 100 }, (_, index) => index + 1),
    },
    nativeExpected: true,
  },
  {
    name: "durations-empty-video",
    item: { ...videoBase, supported_durations: [0, "x", 2.5] },
    nativeExpected: true,
  },
  {
    name: "capabilities-nonarray",
    item: { ...imageBase, capabilities: "image-editing" },
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    item: { ...imageBase, name: "Café Model" },
    nativeExpected: false,
  },
];

for (const entry of cases) {
  process.env.OPENBOT_SUNRA_CATALOG_DISABLED = "1";
  const expected = sunraCatalogEntry(entry.item);
  delete process.env.OPENBOT_SUNRA_CATALOG_DISABLED;
  const actual = sunraCatalogEntry(entry.item);
  const native = sunraCatalogEntryNative(entry.item);
  record(
    `entry:${entry.name}`,
    same(actual, expected) && (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

for (const kind of ["image", "video"] as const) {
  process.env.OPENBOT_SUNRA_CATALOG_DISABLED = "1";
  const expected = sunraFixedPlan(kind);
  delete process.env.OPENBOT_SUNRA_CATALOG_DISABLED;
  const native = sunraFixedPlanNative(kind);
  record(`fixed-plan:${kind}`, same(sunraFixedPlan(kind), expected) && same(native, expected), native !== undefined);
}

const listCases = [
  { name: "records", value: [{}, { a: 1 }], expected: true },
  { name: "array-entry", value: [{}, []], expected: false },
  { name: "null-entry", value: [{}, null], expected: false },
  { name: "string-value", value: "text", expected: false },
  { name: "null-value", value: null, expected: false },
];

for (const entry of listCases) {
  process.env.OPENBOT_SUNRA_CATALOG_DISABLED = "1";
  const expected = isSunraModelList(entry.value);
  delete process.env.OPENBOT_SUNRA_CATALOG_DISABLED;
  const native = isSunraModelListNative(entry.value);
  record(
    `model-list:${entry.name}`,
    isSunraModelList(entry.value) === expected && expected === entry.expected && native === expected,
    native !== undefined,
  );
}

process.env.OPENBOT_SUNRA_CATALOG_DISABLED = "1";
const disabledExpected = sunraCatalogEntry({ ...imageBase });
const disabledFacade = sunraCatalogEntry({ ...imageBase });
const disabledNative = sunraCatalogEntryNative({ ...imageBase });
delete process.env.OPENBOT_SUNRA_CATALOG_DISABLED;
record("disabled:facade-fallback", same(disabledFacade, disabledExpected) && disabledNative === undefined, false);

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
  throw new Error(`${report.failed} sunra catalog case(s) differ. See ${join(outDir, "report.json")}`);
}
