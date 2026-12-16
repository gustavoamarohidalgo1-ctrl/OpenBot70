import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CreditMediaModel } from "@openbot/contracts/credit-media";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { nativePlan } from "../src/backend/agent/credit-media-plan-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "credit-media-plan-native-e2e");
mkdirSync(outDir, { recursive: true });

const results: { name: string; pass: boolean }[] = [];
function check(name: string, run: () => void): void {
  let pass = true;
  try {
    run();
  } catch (cause) {
    pass = false;
    process.stderr.write(`${name}: ${cause instanceof Error ? cause.message : String(cause)}\n`);
  }
  results.push({ name, pass });
}

const imageModel: CreditMediaModel = {
  id: "image-text",
  kind: "image",
  name: "Image Text",
  maker: "Maker",
  variant: null,
  aspects: ["16:9", "1:1", "3:4"],
  defaultAspect: "1:1",
  resolutions: ["1K", "2K"],
  defaultResolution: "2K",
  durations: [],
  defaultDuration: null,
  frames: 0,
  references: 0,
  audio: false,
  maxCount: 1,
  promptRequired: true,
  prices: [
    { resolution: "1K", unit: "item", credits: 2, silentCredits: null },
    { resolution: "2K", unit: "item", credits: 3, silentCredits: null },
  ],
};

const freeImage: CreditMediaModel = {
  ...imageModel,
  id: "image-free",
  name: "Image Free",
  welcome: true,
  prices: [{ resolution: null, unit: "item", credits: 2, silentCredits: null }],
};

const videoModel: CreditMediaModel = {
  id: "video-both",
  kind: "video",
  name: "Video Both",
  maker: "Maker",
  variant: null,
  aspects: ["9:16", "16:9"],
  defaultAspect: "16:9",
  resolutions: ["720p", "1080p"],
  defaultResolution: "720p",
  durations: [4, 8],
  defaultDuration: 4,
  frames: 2,
  references: 2,
  audio: true,
  maxCount: 1,
  promptRequired: true,
  prices: [
    { resolution: "720p", unit: "second", credits: 7, silentCredits: 3 },
    { resolution: "1080p", unit: "second", credits: 15.5, silentCredits: 8 },
  ],
};

const freeVideo: CreditMediaModel = {
  ...videoModel,
  id: "video-free",
  name: "Video Free",
  welcome: true,
  defaultDuration: 8,
  prices: [
    { resolution: "360p", unit: "second", credits: 1.2, silentCredits: null },
    { resolution: "720p", unit: "second", credits: 2.4, silentCredits: null },
  ],
  resolutions: ["360p", "720p"],
  defaultResolution: "720p",
  durations: [4, 8],
};

const models: CreditMediaModel[] = [imageModel, freeImage, videoModel, freeVideo];
const emptyInputs = { first: null, last: null, references: [] };

check("tool-args-list", () => {
  const empty = nativePlan<{ ok: boolean; kind: string | null }>({ op: "toolArgs", tool: "list_media_models" });
  assert.equal(empty?.ok, true);
  assert.equal(empty?.kind, null);
  const nullArgs = nativePlan<{ ok: boolean; kind: string | null }>({
    op: "toolArgs",
    tool: "list_media_models",
    arguments: null,
  });
  assert.equal(nullArgs?.kind, null);
  const video = nativePlan<{ ok: boolean; kind: string | null }>({
    op: "toolArgs",
    tool: "list_media_models",
    arguments: { kind: "video" },
  });
  assert.equal(video?.kind, "video");
  const badKind = nativePlan<{ ok: boolean; error: string }>({
    op: "toolArgs",
    tool: "list_media_models",
    arguments: { kind: "audio" },
  });
  assert.equal(badKind?.ok, false);
  assert.match(badKind?.error ?? "", /Invalid option/);
  const unknown = nativePlan<{ ok: boolean; error: string }>({
    op: "toolArgs",
    tool: "list_media_models",
    arguments: { extra: true },
  });
  assert.equal(unknown?.ok, false);
  assert.match(unknown?.error ?? "", /Unrecognized key/);
});

check("tool-args-image-normalizes", () => {
  const parsed = nativePlan<{
    ok: boolean;
    kind: string;
    args: Record<string, unknown>;
    inputs: { first: null; last: null; references: string[] };
  }>({
    op: "toolArgs",
    tool: "generate_image",
    arguments: {
      images: [" /tmp/a.png ", "b.jpg"],
      resolution: " 1K ",
      aspect: " 16:9 ",
      model: " image-text ",
      prompt: "A red boat",
    },
  });
  assert.equal(parsed?.ok, true);
  assert.equal(parsed?.kind, "image");
  assert.deepStrictEqual(Object.keys(parsed?.args ?? {}), ["prompt", "model", "aspect", "resolution"]);
  assert.equal(parsed?.args.model, "image-text");
  assert.equal(parsed?.args.aspect, "16:9");
  assert.deepStrictEqual(parsed?.inputs, { first: null, last: null, references: ["/tmp/a.png", "b.jpg"] });
});

check("tool-args-rejects-invalid", () => {
  const imageWithFrame = nativePlan<{ ok: boolean; error: string }>({
    op: "toolArgs",
    tool: "generate_image",
    arguments: { prompt: "x", firstFrame: "/tmp/a.png" },
  });
  assert.equal(imageWithFrame?.ok, false);
  assert.match(imageWithFrame?.error ?? "", /Unrecognized key: "firstFrame"/);
  const tooLong = nativePlan<{ ok: boolean; error: string }>({
    op: "toolArgs",
    tool: "generate_image",
    arguments: { prompt: "x".repeat(4001) },
  });
  assert.equal(tooLong?.ok, false);
  assert.match(tooLong?.error ?? "", /Too big/);
  const missing = nativePlan<{ ok: boolean; error: string }>({
    op: "toolArgs",
    tool: "generate_video",
    arguments: null,
  });
  assert.equal(missing?.ok, false);
  assert.match(missing?.error ?? "", /expected object, received null/);
  const badDuration = nativePlan<{ ok: boolean; error: string }>({
    op: "toolArgs",
    tool: "generate_video",
    arguments: { prompt: "x", duration: 601 },
  });
  assert.equal(badDuration?.ok, false);
  assert.match(badDuration?.error ?? "", /Too big/);
  const badImages = nativePlan<{ ok: boolean; error: string }>({
    op: "toolArgs",
    tool: "generate_image",
    arguments: { prompt: "x", images: Array.from({ length: 9 }, (_, index) => `p${index}.png`) },
  });
  assert.equal(badImages?.ok, false);
  assert.match(badImages?.error ?? "", /<=8 items/);
});

check("tool-args-video-inputs", () => {
  const parsed = nativePlan<{
    ok: boolean;
    args: Record<string, unknown>;
    inputs: { first: string | null; last: string | null; references: string[] };
  }>({
    op: "toolArgs",
    tool: "generate_video",
    arguments: { prompt: "Waves", duration: 8, audio: false, firstFrame: " f.png ", lastFrame: "l.png" },
  });
  assert.equal(parsed?.ok, true);
  assert.deepStrictEqual(Object.keys(parsed?.args ?? {}), ["prompt", "duration", "audio"]);
  assert.equal(parsed?.args.audio, false);
  assert.deepStrictEqual(parsed?.inputs, { first: "f.png", last: "l.png", references: [] });
});

check("plan-job-cost-and-problem", () => {
  const planned = nativePlan<{ error: string | null; planned: { cost: number; job: Record<string, unknown> } | null }>({
    op: "planJob",
    models,
    kind: "image",
    args: { prompt: "A red boat", model: "image-text", aspect: "16:9", resolution: "1K" },
    inputs: emptyInputs,
    defaultModels: [],
    listTool: "list_media_models",
  });
  assert.equal(planned?.error, null);
  assert.equal(planned?.planned?.cost, 2);
  assert.equal(planned?.planned?.job.resolution, "1K");
  const badAspect = nativePlan<{ error: string | null }>({
    op: "planJob",
    models,
    kind: "image",
    args: { prompt: "x", aspect: "2:1" },
    inputs: emptyInputs,
    defaultModels: [],
    listTool: "list_media_models",
  });
  assert.equal(badAspect?.error, "aspect must be one of: 16:9, 1:1, 3:4.");
  const noPrompt = nativePlan<{ error: string | null }>({
    op: "planJob",
    models,
    kind: "image",
    args: { prompt: "   " },
    inputs: emptyInputs,
    defaultModels: [],
    listTool: "list_media_models",
  });
  assert.equal(noPrompt?.error, "prompt is required for this model.");
  const silentVideo = nativePlan<{ error: string | null; planned: { cost: number } | null }>({
    op: "planJob",
    models,
    kind: "video",
    args: { prompt: "Waves", model: "video-both", duration: 8, audio: false },
    inputs: emptyInputs,
    defaultModels: [],
    listTool: "list_media_models",
  });
  assert.equal(silentVideo?.planned?.cost, 24);
  const noPrice = nativePlan<{ error: string | null }>({
    op: "planJob",
    models: [{ ...imageModel, prices: [] }],
    kind: "image",
    args: { prompt: "x" },
    inputs: emptyInputs,
    defaultModels: [],
    listTool: "list_media_models",
  });
  assert.equal(noPrice?.error, "image-text has no price for this request. Choose another resolution or model.");
  const inputProblem = nativePlan<{ error: string | null }>({
    op: "planJob",
    models,
    kind: "image",
    args: { prompt: "x", model: "image-text", images: ["a.png"] },
    inputs: { first: null, last: null, references: ["a.png"] },
    defaultModels: [],
    listTool: "list_media_models",
  });
  assert.equal(inputProblem?.error, "image-text takes no reference pictures.");
});

check("free-fit-plan", () => {
  const video = nativePlan<{ cost: number; job: Record<string, unknown> } | null>({
    op: "freeFitPlan",
    models,
    kind: "video",
    args: { prompt: "A slow river" },
    inputs: emptyInputs,
    credits: 10,
    listTool: "list_media_models",
  });
  assert.equal(video?.cost, 9.6);
  assert.equal(video?.job.resolution, "360p");
  assert.equal(video?.job.duration, 8);
  const image = nativePlan<{ cost: number; model: { id: string } } | null>({
    op: "freeFitPlan",
    models,
    kind: "image",
    args: { prompt: "A green kite" },
    inputs: emptyInputs,
    credits: 10,
    listTool: "list_media_models",
  });
  assert.equal(image?.model.id, "image-free");
  assert.equal(image?.cost, 2);
  const none = nativePlan<unknown>({
    op: "freeFitPlan",
    models,
    kind: "image",
    args: { prompt: "x" },
    inputs: emptyInputs,
    credits: 1,
    listTool: "list_media_models",
  });
  assert.equal(none, null);
});

check("spendable-and-free-instead", () => {
  const paid = nativePlan<number>({ op: "spendable", balance: { available: 10, welcome: 10 }, welcome: false });
  assert.equal(paid, 0);
  const free = nativePlan<number>({ op: "spendable", balance: { available: 10, welcome: 10 }, welcome: true });
  assert.equal(free, 10);
  const mixedPaid = nativePlan<number>({ op: "spendable", balance: { available: 15, welcome: 5 }, welcome: false });
  assert.equal(mixedPaid, 10);
  const mixedFree = nativePlan<number>({ op: "spendable", balance: { available: 15, welcome: 5 }, welcome: true });
  assert.equal(mixedFree, 10);
  const asked = {
    model: imageModel,
    job: { model: "image-text", prompt: "x", aspect: "1:1", resolution: "2K", duration: null, count: 1, audio: false },
    inputs: emptyInputs,
    cost: 3,
    freeNote: null,
  };
  const freeInstead = nativePlan<{
    planned: { model: { id: string }; cost: number };
    spendable: number;
  } | null>({
    op: "freeInstead",
    models,
    kind: "image",
    args: { prompt: "x" },
    asked,
    balance: { wallet: "personal", available: 10, welcome: 10 },
    listTool: "list_media_models",
  });
  assert.equal(freeInstead?.planned.model.id, "image-free");
  assert.equal(freeInstead?.planned.cost, 2);
  assert.equal(freeInstead?.spendable, 0);
  const none = nativePlan<unknown>({
    op: "freeInstead",
    models,
    kind: "image",
    args: { prompt: "x" },
    asked,
    balance: { wallet: "personal", available: 10 },
    listTool: "list_media_models",
  });
  assert.equal(none, null);
  const enough = nativePlan<unknown>({
    op: "freeInstead",
    models,
    kind: "image",
    args: { prompt: "x" },
    asked: { ...asked, cost: 1 },
    balance: { wallet: "personal", available: 100 },
    listTool: "list_media_models",
  });
  assert.equal(enough, null);
});

check("list-result", () => {
  const result = nativePlan<{
    balance: number | null;
    freeCredits?: number;
    agentsCanUseCredits: boolean;
    askAboveCredits: number;
    defaultModels: { image: string | null; video: string | null };
    models: { id: string; firstFrame?: boolean }[];
  }>({
    op: "listResult",
    models,
    balance: { wallet: "personal", available: 9, welcome: 5 },
    kind: "video",
    agentsCanUseCredits: true,
    askAboveCredits: 50,
    preferred: { image: ["image-missing", "image-text"], video: [] },
  });
  assert.equal(result?.balance, 9);
  assert.equal(result?.freeCredits, 5);
  assert.equal(result?.defaultModels.image, "image-text");
  assert.equal(result?.defaultModels.video, null);
  assert.deepStrictEqual(
    result?.models.map((model) => model.id),
    ["video-both", "video-free"],
  );
  assert.equal(result?.models[0]?.firstFrame, true);
  const noWelcome = nativePlan<{
    freeCredits?: number;
    defaultModels: { image: string | null; video: string | null };
  }>({
    op: "listResult",
    models,
    balance: { wallet: "personal", available: 0 },
    kind: null,
    agentsCanUseCredits: false,
    askAboveCredits: 10,
    preferred: { image: [], video: ["video-free"] },
  });
  assert.equal("freeCredits" in (noWelcome ?? {}), false);
  assert.deepStrictEqual(noWelcome?.defaultModels, { image: null, video: "video-free" });
});

check("free-choice", () => {
  const asked = {
    model: imageModel,
    job: { model: "image-text", prompt: "x", aspect: "1:1", resolution: "2K", duration: null, count: 1, audio: false },
    inputs: emptyInputs,
    cost: 3,
    freeNote: null,
  };
  const freePlanned = {
    model: freeImage,
    job: { model: "image-free", prompt: "x", aspect: "1:1", resolution: null, duration: null, count: 1, audio: false },
    inputs: emptyInputs,
    cost: 2,
    freeNote: null,
  };
  const adopted = nativePlan<{ error: string | null; planned: { model: { id: string }; freeNote: string | null } }>({
    op: "freeChoice",
    tool: "generate_image",
    asked,
    free: { planned: freePlanned, spendable: 0 },
    named: false,
  });
  assert.equal(adopted?.error, null);
  assert.equal(adopted?.planned.model.id, "image-free");
  assert.match(adopted?.planned.freeNote ?? "", /Image Text/);
  const named = nativePlan<{ error: string | null; planned: unknown }>({
    op: "freeChoice",
    tool: "generate_image",
    asked,
    free: { planned: freePlanned, spendable: 0 },
    named: true,
  });
  assert.match(named?.error ?? "", /model "image-free"/);
  assert.match(named?.error ?? "", /Nothing was spent/);
  assert.equal(named?.planned, null);
  const plain = nativePlan<{ error: string | null; planned: { model: { id: string } } }>({
    op: "freeChoice",
    tool: "generate_image",
    asked,
    free: null,
    named: false,
  });
  assert.equal(plain?.error, null);
  assert.equal(plain?.planned.model.id, "image-text");
});

check("input-roles-and-note-plan", () => {
  const roles = nativePlan<{ role: string; path: string }[]>({
    op: "inputRoles",
    inputs: { first: "f.png", last: "l.png", references: ["r1.png", "r2.png"] },
  });
  assert.deepStrictEqual(roles, [
    { role: "first", path: "f.png" },
    { role: "last", path: "l.png" },
    { role: "reference", path: "r1.png" },
    { role: "reference", path: "r2.png" },
  ]);
  const planned = {
    model: videoModel,
    job: { model: "video-both", prompt: "x", aspect: "16:9", resolution: "720p", duration: 8, count: 1, audio: true },
    inputs: emptyInputs,
    cost: 56,
    freeNote: null,
  };
  const videoFacts = nativePlan<Record<string, unknown>>({
    op: "notePlan",
    kind: "video",
    planned,
  });
  assert.deepStrictEqual(videoFacts, {
    model: "video-both",
    cost: 56,
    resolution: "720p",
    durationSeconds: 8,
    audio: true,
  });
  const imageFacts = nativePlan<Record<string, unknown>>({
    op: "notePlan",
    kind: "image",
    planned,
  });
  assert.equal(imageFacts?.audio, null);
});

check("hold-texts", () => {
  const notAsked = nativePlan<string>({ op: "notAskedText", blocked: { reason: "balance", balance: 4 }, cost: 12 });
  assert.equal(
    notAsked,
    "This costs 12 credits, and the balance is 4. The user turned off credit requests, so OpenBot did not ask. Nothing was spent. Do not try again with credits in this turn. Tell the user once, in a few words, that you skipped this step.",
  );
  const agentsOff = nativePlan<string>({ op: "notAskedText", blocked: { reason: "agentsOff", balance: null }, cost: 12 });
  assert.match(agentsOff ?? "", /^Agents on this server cannot use credits\./);
  const skip = nativePlan<{ answer: string; outcome: string | null; text: string | null; mute: boolean }>({
    op: "holdResolution",
    answer: { action: "skip" },
  });
  assert.deepStrictEqual(skip, {
    answer: "skipped",
    outcome: "skipped",
    text: "The user skipped this step. Nothing was spent. Do not try again with credits in this turn.",
    mute: false,
  });
  const mute = nativePlan<{ answer: string; outcome: string | null; text: string | null; mute: boolean }>({
    op: "holdResolution",
    answer: { action: "mute", via: "remote" },
  });
  assert.equal(mute?.answer, "muted");
  assert.equal(mute?.outcome, "muted");
  assert.equal(mute?.mute, true);
  assert.match(mute?.text ?? "", /not to ask about credits again/);
  const cont = nativePlan<{ answer: string; outcome: string | null; text: string | null; mute: boolean }>({
    op: "holdResolution",
    answer: { action: "continue", enabled: true },
  });
  assert.deepStrictEqual(cont, { answer: "enabled", outcome: null, text: null, mute: false });
  const stopped = nativePlan<{ answer: string; outcome: string | null; text: string | null; mute: boolean }>({
    op: "holdResolution",
    answer: { action: "skip", stopped: true },
  });
  assert.equal(stopped?.answer, "stopped");
  assert.equal(stopped?.outcome, "stopped");
  assert.equal(stopped?.mute, false);
  const funded = nativePlan<string>({ op: "fundedText", cost: 124, spendable: 100 });
  assert.equal(
    funded,
    "This costs 124 credits, and the balance for this model is 100. Tell the user to add credits in Settings > Credits. Nothing was spent.",
  );
});

check("shown-fields", () => {
  const plannedImage = {
    model: imageModel,
    job: { model: "image-text", prompt: "A red boat", aspect: "16:9", resolution: "1K", duration: null, count: 1, audio: false },
    inputs: emptyInputs,
    cost: 2,
    freeNote: null,
  };
  const image = nativePlan<{
    name: string;
    itemType: string;
    imageGeneration: { prompt: string; resolution: string; aspectRatio: string };
  }>({
    op: "shownFields",
    kind: "image",
    extension: "png",
    planned: plannedImage,
    size: { width: 1920, height: 1080 },
  });
  assert.equal(image?.name, "generated-image.png");
  assert.equal(image?.itemType, "image_generation");
  assert.deepStrictEqual(image?.imageGeneration, {
    prompt: "A red boat",
    resolution: "1920 × 1080",
    aspectRatio: "landscape",
  });
  const imageWithoutSize = nativePlan<{ imageGeneration: { resolution: string; aspectRatio: string } }>({
    op: "shownFields",
    kind: "image",
    extension: "webp",
    planned: { ...plannedImage, job: { ...plannedImage.job, aspect: null } },
    size: null,
  });
  assert.equal(imageWithoutSize?.imageGeneration.resolution, "1K");
  assert.equal(imageWithoutSize?.imageGeneration.aspectRatio, "square");
  const plannedVideo = {
    model: videoModel,
    job: { model: "video-both", prompt: "Waves crash", aspect: "9:16", resolution: "1080p", duration: 8, count: 1, audio: true },
    inputs: emptyInputs,
    cost: 124,
    freeNote: null,
  };
  const video = nativePlan<{
    name: string;
    itemType: string;
    videoGeneration: { prompt: string; aspectRatio: string; durationSeconds?: number; resolution?: string };
  }>({
    op: "shownFields",
    kind: "video",
    extension: "mp4",
    planned: plannedVideo,
    size: null,
  });
  assert.equal(video?.name, "waves-crash.mp4");
  assert.equal(video?.itemType, "video_generation");
  assert.deepStrictEqual(video?.videoGeneration, {
    prompt: "Waves crash",
    aspectRatio: "portrait",
    durationSeconds: 8,
    resolution: "1080p",
  });
  const noPromptVideo = nativePlan<{ name: string; videoGeneration: Record<string, unknown> }>({
    op: "shownFields",
    kind: "video",
    extension: "bin",
    planned: { ...plannedVideo, job: { ...plannedVideo.job, prompt: "", duration: null, resolution: null } },
    size: null,
  });
  assert.equal(noPromptVideo?.name, "generated-video.mp4");
  assert.equal("durationSeconds" in (noPromptVideo?.videoGeneration ?? {}), false);
  assert.equal("resolution" in (noPromptVideo?.videoGeneration ?? {}), false);
});

check("make-request-and-delivery-result", () => {
  const plannedImage = {
    model: imageModel,
    job: { model: "image-text", prompt: "A red boat", aspect: "16:9", resolution: "1K", duration: null, count: 1, audio: false },
    inputs: emptyInputs,
    cost: 2,
    freeNote: "used free credits",
  };
  const roles = [
    { role: "first", path: "f.png" },
    { role: "reference", path: "r.png" },
  ];
  const request = nativePlan<{
    jobId: string;
    model: { id: string };
    job: { prompt: string };
    images: { role: string; attachmentId: string }[];
  }>({ op: "makeRequest", jobId: "job-1", planned: plannedImage, roles });
  assert.deepStrictEqual(request?.images, [
    { role: "first", attachmentId: "0" },
    { role: "reference", attachmentId: "1" },
  ]);
  assert.equal(request?.model.id, "image-text");
  const imageResult = nativePlan<Record<string, unknown>>({
    op: "deliveryResult",
    kind: "image",
    planned: plannedImage,
    credits: 2,
    size: { width: 1920, height: 1080 },
    file: "/saved/generated/generated-image.png",
  });
  assert.deepStrictEqual(imageResult, {
    status: "shown",
    model: "image-text",
    credits: 2,
    width: 1920,
    height: 1080,
    file: "/saved/generated/generated-image.png",
    note: "used free credits",
  });
  const plannedVideo = {
    model: videoModel,
    job: { model: "video-both", prompt: "Waves", aspect: "16:9", resolution: null, duration: null, count: 1, audio: false },
    inputs: emptyInputs,
    cost: 0,
    freeNote: null,
  };
  const videoResult = nativePlan<Record<string, unknown>>({
    op: "deliveryResult",
    kind: "video",
    planned: plannedVideo,
    credits: 7,
    size: null,
    file: null,
  });
  assert.deepStrictEqual(videoResult, {
    status: "shown",
    model: "video-both",
    credits: 7,
    duration: null,
    resolution: null,
  });
});

check("late-result-text", () => {
  const texts = {
    failed: "FAILED __REASON__",
    notSaved: "NOT_SAVED",
    shownImage: "SHOWN_IMAGE",
    shownVideo: "SHOWN_VIDEO",
    fileText: "saved {file}",
  };
  const failed = nativePlan<string>({
    op: "lateResultText",
    success: false,
    kind: "image",
    text: JSON.stringify({ error: "policy" }),
    texts,
  });
  assert.equal(failed, "FAILED policy");
  const failedDefault = nativePlan<string>({
    op: "lateResultText",
    success: false,
    kind: "video",
    text: "not json",
    texts,
  });
  assert.equal(failedDefault, "FAILED NOT_SAVED");
  const failedBadShape = nativePlan<string>({
    op: "lateResultText",
    success: false,
    kind: "video",
    text: JSON.stringify({ error: 4 }),
    texts,
  });
  assert.equal(failedBadShape, "FAILED NOT_SAVED");
  const shown = nativePlan<string>({
    op: "lateResultText",
    success: true,
    kind: "image",
    text: JSON.stringify({ file: "/tmp/out.png", extra: true }),
    texts,
  });
  assert.equal(shown, "SHOWN_IMAGE saved /tmp/out.png");
  const shownNoFile = nativePlan<string>({
    op: "lateResultText",
    success: true,
    kind: "video",
    text: null,
    texts,
  });
  assert.equal(shownNoFile, "SHOWN_VIDEO");
});

check("making-response", () => {
  const response = nativePlan<{
    success: boolean;
    contentItems: { type: string; text: string }[];
  }>({ op: "makingResponse" });
  assert.equal(response?.success, true);
  const item = response?.contentItems[0];
  assert.equal(item?.type, "inputText");
  const data = JSON.parse(item?.text ?? "{}") as Record<string, unknown>;
  assert.equal(data.status, "making");
  assert.match(String(data.next), /Do not call the tool again/);
  assert.ok(isDynamicRecord(data));
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
if (failed.length > 0) process.exit(1);
