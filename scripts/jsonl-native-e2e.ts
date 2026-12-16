import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { JsonLineDecoder, limitLineLength } from "../src/backend/jsonl";
import { feedJsonLineNative, limitJsonLineNative, takeJsonLineNative } from "../src/backend/jsonl-native";
import type { RpcMessage } from "../src/backend/protocol";

const outDir = join(import.meta.dir, "..", ".openbot-build", "jsonl-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Chunk = string | Uint8Array;

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

interface DecoderRunResult {
  readonly messages: readonly RpcMessage[];
  readonly error: string | null;
}

interface LimitRunResult {
  readonly output: string;
  readonly error: string | null;
}

function runDecoder(chunks: readonly Chunk[], limitBytes?: number, endChunk?: Chunk): DecoderRunResult {
  const decoder = limitBytes === undefined ? new JsonLineDecoder() : new JsonLineDecoder(limitBytes);
  const messages: RpcMessage[] = [];
  try {
    for (const chunk of chunks) messages.push(...decoder.push(chunk));
    messages.push(...decoder.end(endChunk));
    return { messages, error: null };
  } catch (error) {
    return { messages, error: errorText(error) };
  }
}

async function runLimit(chunks: readonly string[], limit: number): Promise<LimitRunResult> {
  const stream = limitLineLength(() => new Error("overflow-test"), limit);
  const parts: Buffer[] = [];
  let failure: string | null = null;
  stream.on("data", (chunk: Buffer) => parts.push(Buffer.from(chunk)));
  const done = new Promise<void>((resolve) => {
    stream.on("end", () => resolve());
    stream.on("error", (error: Error) => {
      failure = errorText(error);
      resolve();
    });
  });
  for (const chunk of chunks) {
    if (failure !== null) break;
    await new Promise<void>((resolve) => {
      stream.write(chunk, () => resolve());
    });
  }
  if (failure === null) stream.end();
  await done;
  return { output: Buffer.concat(parts).toString("utf8"), error: failure };
}

function compareDecoder(name: string, makeChunks: () => readonly Chunk[], limitBytes?: number, endChunk?: Chunk): void {
  process.env.OPENBOT_JSONL_DISABLED = "1";
  const expected = runDecoder(makeChunks(), limitBytes, endChunk);
  delete process.env.OPENBOT_JSONL_DISABLED;
  const native = runDecoder(makeChunks(), limitBytes, endChunk);
  process.env.OPENBOT_JSONL_DISABLED = "1";
  const fallback = runDecoder(makeChunks(), limitBytes, endChunk);
  delete process.env.OPENBOT_JSONL_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

async function compareLimit(name: string, chunks: readonly string[], limit: number): Promise<void> {
  process.env.OPENBOT_JSONL_DISABLED = "1";
  const expected = await runLimit(chunks, limit);
  delete process.env.OPENBOT_JSONL_DISABLED;
  const native = await runLimit(chunks, limit);
  process.env.OPENBOT_JSONL_DISABLED = "1";
  const fallback = await runLimit(chunks, limit);
  delete process.env.OPENBOT_JSONL_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const lineA = `{"method":"a","params":{"n":1}}`;
const lineB = `{"method":"b","params":{"text":"café"}}`;

compareDecoder("single-line", () => [`${lineA}\n`]);
compareDecoder("two-lines-one-chunk", () => [`${lineA}\n${lineB}\n`]);
compareDecoder("split-mid-line", () => [`{"method":"a"`, `,"params":{"n":1}}\n{"method":"b"}\n`]);
compareDecoder("byte-by-byte", () => {
  const bytes = Buffer.from(`${lineA}\n${lineB}\n`, "utf8");
  const chunks: Uint8Array[] = [];
  for (let index = 0; index < bytes.length; index += 1) chunks.push(bytes.subarray(index, index + 1));
  return chunks;
});
compareDecoder("split-mid-utf8", () => {
  const bytes = Buffer.from(`${lineB}\n`, "utf8");
  const cut = bytes.indexOf(0xc3);
  return [bytes.subarray(0, cut + 1), bytes.subarray(cut + 1)];
});
compareDecoder("empty-and-ws-lines", () => ["\n", "  \n", `${lineA}\n`, "\r\n"]);
compareDecoder("crlf", () => [`${lineA}\r\n`]);
compareDecoder("trailing-line-end", () => [`${lineA}\n`, lineB]);
compareDecoder("end-with-chunk", () => [`${lineA}\n{"method":"b"`], undefined, `,"params":{}}\n`);
compareDecoder("exact-limit-line", () => [`${lineA}\n`], Buffer.byteLength(lineA));
compareDecoder("over-limit-line", () => [`${lineA}\n`], Buffer.byteLength(lineA) - 1);
compareDecoder("hold-overflow", () => ["123456"], 5);
compareDecoder("invalid-json", () => ["not json\n"]);
compareDecoder("invalid-rpc", () => [`{"foo":1}\n`]);
compareDecoder("mixed-string-and-bytes", () => [`${lineA}\n`, Buffer.from(`${lineB}\n`)]);
compareDecoder("subarray-offset", () => {
  const inner = Buffer.from(`${lineA}\n`);
  const outer = Buffer.concat([Buffer.from("XX"), inner, Buffer.from("YY")]);
  return [outer.subarray(2, 2 + inner.length)];
});
compareDecoder("empty-chunks", () => ["", `${lineA}\n`, ""]);

await compareLimit("limit-short-lines", ["ab\ncd\n", "ef\n"], 10);
await compareLimit("limit-exact", ["0123456789"], 10);
await compareLimit("limit-over-single", ["0123456789x"], 10);
await compareLimit("limit-reset-by-newline", ["12345", "ab\ncd", "123456789"], 10);
await compareLimit("limit-multi-newline", ["ab\ncdefghij\nx"], 10);
await compareLimit("limit-exact-ended", ["0123456789", "\n"], 10);

delete process.env.OPENBOT_JSONL_DISABLED;
const fed = feedJsonLineNative("", Buffer.from("abc\ndef"), 100);
const taken = takeJsonLineNative(Buffer.from("tail").toString("hex"), 100);
const limited = limitJsonLineNative(0, Buffer.from("abc\ndef"), 100);
results.push({
  name: "direct-native-facades",
  pass:
    fed !== undefined &&
    fed.overflow === false &&
    fed.heldHex === Buffer.from("def").toString("hex") &&
    fed.linesHex.length === 1 &&
    fed.linesHex[0] === Buffer.from("abc").toString("hex") &&
    taken !== undefined &&
    taken.overflow === false &&
    taken.lineHex === Buffer.from("tail").toString("hex") &&
    limited !== undefined &&
    limited.overflow === false &&
    limited.nextLineBytes === 3,
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} jsonl case(s) differ. See ${join(outDir, "report.json")}`);
}
