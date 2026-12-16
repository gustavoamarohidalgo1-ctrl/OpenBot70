import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  CreditMediaBalance,
  CreditMediaGenerationKind,
  CreditMediaModel,
  CreditMediaRequestProblem,
} from "@openbot/contracts/credit-media";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";

import { operations as creditMediaPlanOps, freeNoteNative } from "../src/backend/agent/credit-media-plan-native";
import { aspectRatioOf, chosenModel, freeNote, listedModel } from "../src/backend/agent/credit-media-tools";

type Blocked = DynamicRecord;
type JobArguments = JobArgsShape;
type MediaApprovalChoice = DynamicRecord;
type MediaApprovalOffer = DynamicRecord;
type Inputs = InputsShape;
type PlannedJob = DynamicRecord & { cost: number };

function settingsText(planned: PlannedJob): string {
  const native = creditMediaPlanOps.settingsTextNative(planned);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function approvalOffer(
  models: readonly CreditMediaModel[],
  kind: CreditMediaGenerationKind,
  planned: PlannedJob,
  defaultModels: readonly string[],
  balance: CreditMediaBalance | null,
): MediaApprovalOffer {
  const native = creditMediaPlanOps.approvalOfferNative.from.document<MediaApprovalOffer>(
    "json",
    models,
    kind,
    planned,
    defaultModels,
    balance,
  );
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function argumentsOf(prompt: string, choice: MediaApprovalChoice): JobArguments {
  const native = creditMediaPlanOps.argumentsOfNative.document<JobArguments>("json", prompt, choice);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function freeNoteText(asked: PlannedJob, free: PlannedJob): string {
  const native = creditMediaPlanOps.freeNoteTextNative(asked, free);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function freeOfferText(tool: string, short: PlannedJob, spendable: number, free: PlannedJob): string {
  const native = creditMediaPlanOps.freeOfferTextNative({ tool, short, spendable, free });
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function settingChoices(model: CreditMediaModel, args: JobArguments): JobArguments[] {
  const native = creditMediaPlanOps.settingChoicesNative.document<JobArguments[]>("json", model, args);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function requestProblemText(model: CreditMediaModel, problem: CreditMediaRequestProblem): string {
  const native = creditMediaPlanOps.requestProblemTextNative(model, problem);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function inputProblem(model: CreditMediaModel, inputs: Inputs): string | null {
  const native = creditMediaPlanOps.inputProblemNative(model, inputs);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function blockedText(blocked: Blocked, cost: number): string {
  const native = creditMediaPlanOps.blockedTextNative(blocked, cost);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function extensionOf(mimeType: string): string {
  const native = creditMediaPlanOps.extensionOfNative(mimeType);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function choiceOf(planned: PlannedJob): MediaApprovalChoice {
  const native = creditMediaPlanOps.choiceOfNative.document<MediaApprovalChoice>("json", planned);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "credit-media-text-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  const nativeValue = native === null ? null : native;
  results.push({
    name,
    pass: native !== undefined && same(nativeValue, expected),
    nativeUsed: native !== undefined,
  });
}

const imageModel: CreditMediaModel = {
  id: "img-pro",
  kind: "image",
  name: "Image Pro",
  maker: "Acme",
  variant: "HD",
  aspects: ["square", "landscape"],
  defaultAspect: "square",
  resolutions: ["1024", "2048"],
  defaultResolution: "1024",
  durations: [],
  defaultDuration: null,
  frames: 0,
  references: 2,
  audio: false,
  maxCount: 4,
  promptRequired: true,
  prices: [
    { resolution: "1024", unit: "item", credits: 3, silentCredits: null },
    { resolution: "2048", unit: "item", credits: 6, silentCredits: 4 },
  ],
  welcome: true,
};
const videoModel: CreditMediaModel = {
  id: "vid-basic",
  kind: "video",
  name: "Video Basic",
  maker: "Acme",
  variant: null,
  aspects: ["landscape"],
  defaultAspect: "landscape",
  resolutions: [],
  defaultResolution: null,
  durations: [5, 10],
  defaultDuration: 5,
  frames: 2,
  references: 0,
  audio: true,
  maxCount: 1,
  promptRequired: false,
  prices: [{ resolution: null, unit: "second", credits: 2, silentCredits: null }],
};

interface InputsShape {
  readonly first: string | null;
  readonly last: string | null;
  readonly references: readonly string[];
}

const inputs: InputsShape = { first: null, last: null, references: [] };
const results: CaseResult[] = [];

const listedNative = creditMediaPlanOps.listedModelNative(imageModel);
push(
  results,
  "listed-model",
  listedNative === undefined ? undefined : JSON.parse(listedNative),
  listedModel(imageModel),
);
push(
  results,
  "input-problem-none",
  creditMediaPlanOps.inputProblemNative(imageModel, inputs),
  inputProblem(imageModel, inputs),
);
push(
  results,
  "input-problem-refs",
  creditMediaPlanOps.inputProblemNative(imageModel, { first: null, last: null, references: ["a", "b", "c"] }),
  inputProblem(imageModel, { first: null, last: null, references: ["a", "b", "c"] }),
);
push(
  results,
  "request-problem-aspect",
  creditMediaPlanOps.requestProblemTextNative(imageModel, "aspect"),
  requestProblemText(imageModel, "aspect"),
);
push(
  results,
  "request-problem-duration",
  creditMediaPlanOps.requestProblemTextNative(videoModel, "duration"),
  requestProblemText(videoModel, "duration"),
);
push(
  results,
  "aspect-ratio",
  creditMediaPlanOps.aspectRatioOfNative("16:9", "square"),
  aspectRatioOf("16:9", "square"),
);
push(
  results,
  "aspect-ratio-fallback",
  creditMediaPlanOps.aspectRatioOfNative("weird", "portrait"),
  aspectRatioOf("weird", "portrait"),
);
push(
  results,
  "extension",
  creditMediaPlanOps.extensionOfNative("image/PNG; charset"),
  extensionOf("image/PNG; charset"),
);
push(results, "extension-bin", creditMediaPlanOps.extensionOfNative("text/plain"), extensionOf("text/plain"));

const chosenNative = creditMediaPlanOps.chosenModelNative({
  models: [imageModel, videoModel],
  requested: null,
  defaultModels: ["img-pro"],
  inputs,
});
push(
  results,
  "chosen-model",
  chosenNative === undefined || chosenNative === null ? chosenNative : JSON.parse(chosenNative),
  chosenModel([imageModel, videoModel], undefined, ["img-pro"], inputs),
);

interface JobArgsShape {
  readonly prompt: string;
  readonly model?: string | undefined;
  readonly aspect?: string | undefined;
  readonly resolution?: string | undefined;
  readonly duration?: number | undefined;
  readonly audio?: boolean | undefined;
}

const args: JobArgsShape = {
  prompt: "a cat",
  model: undefined,
  aspect: "square",
  resolution: undefined,
  duration: undefined,
  audio: false,
};
const settingsNative = creditMediaPlanOps.settingChoicesNative(imageModel, args);
push(
  results,
  "setting-choices",
  settingsNative === undefined ? undefined : JSON.parse(settingsNative),
  settingChoices(imageModel, args),
);

const planned = {
  model: imageModel,
  job: {
    model: "img-pro",
    prompt: "a cat",
    aspect: "square",
    resolution: "1024",
    duration: null,
    count: 1,
    audio: false,
  },
  inputs,
  cost: 3,
  freeNote: null,
};
const freePlanned = {
  model: videoModel,
  job: {
    model: "vid-basic",
    prompt: "a clip",
    aspect: "landscape",
    resolution: null,
    duration: 5,
    count: 1,
    audio: true,
  },
  inputs,
  cost: 10,
  freeNote: "used free credits",
};

push(results, "settings-text", creditMediaPlanOps.settingsTextNative(planned), settingsText(planned));
push(
  results,
  "free-offer-text",
  creditMediaPlanOps.freeOfferTextNative({ tool: "generate_video", short: planned, spendable: 2, free: freePlanned }),
  freeOfferText("generate_video", planned, 2, freePlanned),
);
push(
  results,
  "free-note-text",
  creditMediaPlanOps.freeNoteTextNative(planned, freePlanned),
  freeNoteText(planned, freePlanned),
);
const noteNative = freeNoteNative(freePlanned);
push(results, "free-note", noteNative === undefined ? undefined : JSON.parse(noteNative), freeNote(freePlanned));
const choiceNative = creditMediaPlanOps.choiceOfNative(planned);
push(results, "choice-of", choiceNative === undefined ? undefined : JSON.parse(choiceNative), choiceOf(planned));
const approvalNative = creditMediaPlanOps.approvalOfferNative({
  models: [imageModel, videoModel],
  kind: "image",
  planned,
  defaultModels: ["img-pro"],
  balance: { wallet: "personal", available: 9, welcome: 5 },
});
push(
  results,
  "approval-offer",
  approvalNative === undefined ? undefined : JSON.parse(approvalNative),
  approvalOffer([imageModel, videoModel], "image", planned, ["img-pro"], {
    wallet: "personal",
    available: 9,
    welcome: 5,
  }),
);
const argumentsNative = creditMediaPlanOps.argumentsOfNative("a cat", choiceOf(planned));
push(
  results,
  "arguments-of",
  argumentsNative === undefined ? undefined : JSON.parse(argumentsNative),
  argumentsOf("a cat", choiceOf(planned)),
);
push(
  results,
  "blocked-text",
  creditMediaPlanOps.blockedTextNative({ reason: "balance", balance: 4 }, 12),
  blockedText({ reason: "balance", balance: 4 }, 12),
);
push(
  results,
  "blocked-agents-off",
  creditMediaPlanOps.blockedTextNative({ reason: "agentsOff", balance: null }, 12),
  blockedText({ reason: "agentsOff", balance: null }, 12),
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
  throw new Error(`${report.failed} credit media text case(s) differ. See ${join(outDir, "report.json")}`);
}
