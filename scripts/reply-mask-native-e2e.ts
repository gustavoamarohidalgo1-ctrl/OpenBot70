import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ReplyMask } from "../src/backend/agent/reply-mask";
import { settledBoundaryNative } from "../src/backend/agent/reply-mask-native";
import type { ModelTextMask } from "../src/backend/mcp-redaction";

const outDir = join(import.meta.dir, "..", ".openbot-build", "reply-mask-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];
const owner = { agentId: "agent-1", threadId: "thread-1", turnId: "turn-1" };

function secretMask(): ModelTextMask {
  return {
    mask: (text: string) => text.split("SECRET").join("[x]"),
    holdBack: 6,
  };
}

function identityMask(): ModelTextMask {
  return { mask: (text: string) => text, holdBack: 0 };
}

function chunksOf(text: string, size: number): string[] {
  const parts: string[] = [];
  for (let index = 0; index < text.length; index += size) parts.push(text.slice(index, index + size));
  return parts;
}

function pemKey(lines: number): string {
  const body = Array.from(
    { length: lines },
    (_, index) => `MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC${String(index).padStart(4, "0")}`,
  );
  return ["-----BEGIN PRIVATE KEY-----", ...body, "-----END PRIVATE KEY-----"].join("\n");
}

interface StreamRunResult {
  readonly steps: readonly string[];
  readonly shown: string;
  readonly finished: string | null;
}

function runStream(makeMask: () => ModelTextMask, text: string, chunkSize: number): StreamRunResult {
  const replies = new ReplyMask(makeMask);
  let shown = "";
  const steps: string[] = [];
  for (const delta of chunksOf(text, chunkSize)) {
    shown = replies.append(owner, "message-1", shown, delta);
    steps.push(shown);
  }
  return { steps, shown, finished: replies.finish("message-1")?.text ?? null };
}

function record(name: string, values: readonly unknown[]): void {
  const serialized = values.map((value) => JSON.stringify(value));
  results.push({ name, pass: serialized.every((entry) => entry === serialized[0]) });
}

function compareStream(name: string, makeMask: () => ModelTextMask, text: string, chunkSize: number): void {
  process.env.OPENBOT_REPLY_MASK_DISABLED = "1";
  const expected = runStream(makeMask, text, chunkSize);
  delete process.env.OPENBOT_REPLY_MASK_DISABLED;
  const native = runStream(makeMask, text, chunkSize);
  process.env.OPENBOT_REPLY_MASK_DISABLED = "1";
  const fallback = runStream(makeMask, text, chunkSize);
  delete process.env.OPENBOT_REPLY_MASK_DISABLED;
  record(name, [expected, native, fallback]);
}

function compareCustom(name: string, run: (makeMask: () => ModelTextMask) => unknown): void {
  process.env.OPENBOT_REPLY_MASK_DISABLED = "1";
  const expected = run(secretMask);
  delete process.env.OPENBOT_REPLY_MASK_DISABLED;
  const native = run(secretMask);
  process.env.OPENBOT_REPLY_MASK_DISABLED = "1";
  const fallback = run(secretMask);
  delete process.env.OPENBOT_REPLY_MASK_DISABLED;
  record(name, [expected, native, fallback]);
}

compareStream("short-secret", secretMask, "hello SECRET world ", 3);
compareStream("long-settle-filler", secretMask, `${"word ".repeat(300)}SECRET ${"tail ".repeat(400)}`, 7);
compareStream("long-settle-per-char", secretMask, `${"word ".repeat(200)}SECRET ${"tail ".repeat(200)}`, 1);
compareStream("pem-closed", secretMask, `start\n${pemKey(40)}\nend SECRET tail words here `, 9);
compareStream("pem-unclosed-forced", secretMask, `-----BEGIN PRIVATE KEY-----\n${"A".repeat(21000)}`, 1024);
compareStream("no-spaces-long", secretMask, `${"a".repeat(9000)} SECRET ${"b".repeat(100)}`, 512);
compareStream("unicode-raw", secretMask, `${"café ".repeat(400)}SECRET ${"suite ".repeat(200)}`, 5);
compareStream("identity-long", identityMask, `${"word ".repeat(400)}${"tail ".repeat(400)}`, 13);
compareCustom("finish-turn-two-messages", (makeMask) => {
  const replies = new ReplyMask(makeMask);
  replies.append(owner, "message-1", "", `thinking about SECRET`);
  replies.append({ ...owner, turnId: "turn-2" }, "message-2", "", "other turn");
  return {
    turn1: replies.finishTurn("turn-1"),
    again: replies.finish("message-1") ?? null,
    second: replies.finish("message-2")?.text ?? null,
  };
});

delete process.env.OPENBOT_REPLY_MASK_DISABLED;
results.push({
  name: "direct-boundary-word-repeat",
  pass: settledBoundaryNative("word ".repeat(300), 0) === 475,
});
results.push({
  name: "direct-boundary-empty",
  pass: settledBoundaryNative("", 0) === 0,
});
results.push({
  name: "direct-boundary-invalid-settled",
  pass: settledBoundaryNative("abc", 10) === undefined,
});
results.push({
  name: "direct-boundary-nonascii-gated",
  pass: settledBoundaryNative("café", 0) === undefined,
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} reply-mask case(s) differ. See ${join(outDir, "report.json")}`);
}
