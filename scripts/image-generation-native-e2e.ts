import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodeGeneratedImage,
  generatedImageName,
  generatedMediaKind,
  generatedVideoName,
  imageGenerationFailure,
  imageGenerationUsageLimited,
} from "../src/backend/agent/image-generation";
import { callNativeObject, operations as imageGenerationOps } from "../src/backend/agent/image-generation-native";
import { getRecord, getString, type ThreadItem } from "../src/backend/protocol";

function decodeGeneratedImageNative(value: string, limit: number) {
  return callNativeObject({ op: "decodeImage", value, limit });
}

function itemInfo(item: ThreadItem) {
  const failure = getRecord(item, "failure");
  return imageGenerationOps.imageGenerationInfoNative({
    type: item.type,
    failureMessage: getString(failure, "message"),
    errorString: getString(item, "error"),
    failureString: getString(item, "failure"),
    failureType: getString(failure, "type"),
  });
}
function isVideoGenerationItem(item: ThreadItem): boolean {
  const native = itemInfo(item);
  if (native) return native.isVideo;
  return item.type === "videoGeneration";
}
function isImageGenerationItem(item: ThreadItem): boolean {
  const native = itemInfo(item);
  if (native) return native.isImage;
  return item.type === "image_generation_call" || item.type === "imageGeneration";
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "image-generation-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_IMAGE_GENERATION_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_IMAGE_GENERATION_DISABLED;
  const native = run();
  process.env.OPENBOT_IMAGE_GENERATION_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_IMAGE_GENERATION_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

interface ItemInfoRun {
  readonly isImage: boolean;
  readonly isVideo: boolean;
  readonly kind: "image" | "video" | null;
  readonly failure: string | null;
  readonly usageLimited: boolean;
}

function itemInfoAll(item: ThreadItem): ItemInfoRun {
  return {
    isImage: isImageGenerationItem(item),
    isVideo: isVideoGenerationItem(item),
    kind: generatedMediaKind(item),
    failure: imageGenerationFailure(item),
    usageLimited: imageGenerationUsageLimited(item),
  };
}

const items: Array<{ readonly name: string; readonly item: ThreadItem }> = [
  { name: "image-call", item: { type: "image_generation_call" } },
  { name: "image-gen", item: { type: "imageGeneration" } },
  { name: "video-gen", item: { type: "videoGeneration" } },
  { name: "other-type", item: { type: "message" } },
  { name: "failure-message", item: { type: "imageGeneration", failure: { message: "boom" } } },
  { name: "failure-error-string", item: { type: "imageGeneration", failure: {}, error: "bad output" } },
  { name: "failure-string-field", item: { type: "videoGeneration", failure: "broken pipe" } },
  {
    name: "usage-limited",
    item: { type: "imageGeneration", failure: { type: "usageLimitExceeded", message: "slow down" } },
  },
  { name: "failure-type-other", item: { type: "imageGeneration", failure: { type: "invalid", message: "nope" } } },
  { name: "empty-item", item: { type: "" } },
];

for (const entry of items) {
  compare(`item-${entry.name}`, () => itemInfoAll(entry.item));
}

const imagePaths: readonly string[] = [
  "a/b.PNG",
  "x.jpg",
  "x.jpeg",
  "x.JPEG",
  "x.webp",
  "x.gif",
  "x.avif",
  "x.tiff",
  "noext",
  "a.tar.gz",
  ".png",
  "x.",
  "dir.with.dots/file",
  "UPPER.WEBP",
];
for (const [index, path] of imagePaths.entries()) {
  compare(`image-name-${index}`, () => generatedImageName(path));
}

const videoCases: Array<{ readonly path: string; readonly prompt?: string | null }> = [
  { path: "clip.MP4", prompt: "A Red Apple Falls" },
  { path: "clip.webm", prompt: "one two three four five six seven eight" },
  { path: "clip.mov", prompt: "" },
  { path: "clip.mov", prompt: null },
  { path: "clip.mov" },
  { path: "clip.txt", prompt: "hello world" },
  { path: "noext", prompt: "some prompt here" },
  { path: "clip.mp4", prompt: `${"a".repeat(47)} bbbbb` },
  { path: "clip.mp4", prompt: "123456789 123456789 123456789 123456789 123456789 123456789" },
  { path: "clip.mp4", prompt: "café au lait" },
  { path: "clip.mp4", prompt: "under_score words here" },
];
for (const [index, entry] of videoCases.entries()) {
  compare(`video-name-${index}`, () => generatedVideoName(entry.path, entry.prompt));
}

interface DecodeRun {
  readonly hex: string | null;
  readonly error: string | null;
}

function decodeRun(value: string): DecodeRun {
  try {
    return { hex: Buffer.from(decodeGeneratedImage(value)).toString("hex"), error: null };
  } catch (error) {
    return { hex: null, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

const decodeValues: readonly string[] = [
  "aGVsbG8=",
  "data:image/png;base64,aGVsbG8=",
  "aGVsbG8",
  "YQ==",
  "YWI=",
  "YQ",
  "YWI",
  "",
  "data:,abc",
  "data:text/plain;base64,",
  "aGVs*bG8=",
  "YQ==YQ==",
  "====",
  "YQ===",
  "aGVsbG8gd29ybGQ=",
];
for (const [index, value] of decodeValues.entries()) {
  compare(`decode-${index}`, () => decodeRun(value));
}

delete process.env.OPENBOT_IMAGE_GENERATION_DISABLED;
results.push({
  name: "direct-decode-facade",
  pass:
    decodeGeneratedImageNative("aGVsbG8=", 100) !== undefined &&
    decodeGeneratedImageNative("aGVsbG8=", 100)?.bytesHex === Buffer.from("hello").toString("hex"),
});
results.push({
  name: "direct-decode-too-large-encoded",
  pass: decodeGeneratedImageNative("QUJDREVGR0hJSg==", 4)?.errorKind === "tooLarge",
});
results.push({
  name: "direct-decode-too-large-decoded",
  pass: decodeGeneratedImageNative("aGVsbG8=", 2)?.errorKind === "invalidOrTooLarge",
});
results.push({
  name: "direct-info-facade",
  pass:
    imageGenerationOps.imageGenerationInfoNative({
      type: "videoGeneration",
      failureMessage: null,
      errorString: null,
      failureString: "broken",
      failureType: null,
    })?.kind === "video",
});
results.push({
  name: "direct-video-unicode-gated",
  pass: imageGenerationOps.generatedVideoNameNative("clip.mp4", "café au lait") === undefined,
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} image-generation case(s) differ. See ${join(outDir, "report.json")}`);
}
