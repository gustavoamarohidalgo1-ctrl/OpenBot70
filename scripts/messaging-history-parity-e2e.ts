import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { boundedHistoryNative, resolveMessagingHistoryBinary } from "../src/backend/messaging/messaging-history-native";
import { boundedHistory } from "../src/backend/messaging/messaging-tools";
import type { ContextEntry } from "../src/backend/messaging/messaging-types";
import { runNativeProcess } from "../src/backend/native-process";
import { nativeMessagingReply } from "../src/backend/native-request";
import { translationReply } from "../src/backend/native-translation";

const OUT = resolve(import.meta.dirname, "../.openbot-build/messaging-history-parity-e2e");

const entry = (id: string, extra: Partial<ContextEntry> = {}): ContextEntry => ({
  id,
  authorName: "Ann",
  text: `text ${id}`,
  sentAt: "2026-01-01T00:00:00.000Z",
  ...extra,
});

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const binary = resolveMessagingHistoryBinary();
  assert.ok(binary, "openbot-messaging-history binary not found. Run cargo build for the crate first.");
  const cases: string[] = [];
  const requests = [
    { id: 2, method: "boundedHistory", params: { messages: [] } },
    { id: 1, method: "boundedHistory", params: { messages: [entry("1", { text: "café 😀" })] } },
    { id: 1, method: "boundedHistory", params: { messages: [] } },
  ];
  const { stdout } = await Effect.runPromise(
    runNativeProcess({
      binaryPath: binary,
      input: `${requests.map((request) => JSON.stringify(request)).join("\n")}\n`,
      deadlineMs: 15_000,
    }),
  );
  const direct = nativeMessagingReply(stdout);
  function checkReply(label: string, input: string, expected: unknown) {
    const reply = translationReply(input);
    const selected = reply && ("error" in reply ? { error: reply.error } : { result: reply.result });
    assert.deepEqual(selected, expected, label);
    cases.push(label);
  }
  const result = { messages: boundedHistory([entry("1", { text: "café 😀" })]) };
  if (direct !== undefined || process.env.CI === "true") {
    assert.ok(direct, "The native messaging reply selector did not return the process result.");
    assert.deepEqual(JSON.parse(direct), { result });
    cases.push("native-first-matching-reply");
  }
  checkReply("first-matching-reply", stdout, { result });
  checkReply("skip-noise", `invalid\n{"id":"1","result":false}\r\n{"id":1}\n${stdout}`, { result });
  checkReply("error-first", `{"id":1,"error":null,"result":42}\n${stdout}`, { error: null });
  checkReply("missing-reply", '{"kind":"ready"}\n{"id":2,"result":{}}', undefined);
  checkReply("explicit-null", '{"id":1.0,"result":null}', { result: null });
  checkReply("invalid-nul", `bad\0line\n${stdout}`, { result });
  checkReply("escaped-text", '{"id":1,"result":"\\ud83d"}', { result: "\ud83d" });
  checkReply("escaped-high-key", `{"id":1,"before\\uD800after":0,"result":"first"}\n${stdout}`, { result: "first" });
  checkReply("escaped-low-key", `{"id":1,"\\udfff":0,"error":false}\n${stdout}`, { error: false });
  checkReply("escaped-key-other-id", `{"id":2,"\\udfff":0,"error":false}\n${stdout}`, { result });
  checkReply("escaped-nested-key", '{"id":1,"result":{"\\ud800":1}}', { result: { "\ud800": 1 } });
  const check = async (label: string, messages: ContextEntry[]) => {
    const actual = await runCauseEffect(boundedHistoryNative(messages));
    const expected = boundedHistory(messages);
    assert.deepEqual(actual, expected, `${label} differs`);
    cases.push(label);
  };

  await check("empty", []);
  await check("short", [entry("1"), entry("2"), entry("3")]);
  await check("exact-limit-text", [entry("1", { text: "x".repeat(2_000) })]);
  await check("over-limit-text", [entry("1", { text: "y".repeat(2_500) })]);
  await check("astral-text-slice", [entry("1", { text: `${"z".repeat(1_999)}😀${"w".repeat(500)}` })]);
  await check("astral-text-complete-pair", [entry("1", { text: `${"z".repeat(1_998)}😀${"w".repeat(500)}` })]);
  const many = Array.from({ length: 30 }, (_, index) =>
    entry(String(index + 1), { text: "m".repeat(1_000), authorName: `User${index + 1}` }),
  );
  await check("budget-keeps-newest", many);
  const astral = Array.from({ length: 30 }, (_, index) =>
    entry(String(index + 1), { text: "😀".repeat(600), authorName: "A" }),
  );
  await check("budget-counts-utf16", astral);
  await check("files-with-and-without-path", [
    entry("1", {
      files: [
        { id: "F1", name: "a.png", mimeType: "image/png", size: 42, url: "https://cdn/a" },
        { id: "F2", name: "b.pdf", mimeType: "application/pdf", size: 7, url: "https://cdn/b", path: "/tmp/b.pdf" },
      ],
    }),
    entry("2", { files: [] }),
    entry("3"),
  ]);
  await check("files-quote-in-name", [
    entry("1", { files: [{ id: "F1", name: 'a"b\\c.png', mimeType: "image/png", size: 1, url: "https://cdn/a" }] }),
  ]);
  await check("direction-preserved", [
    entry("1", { direction: "incoming" }),
    entry("2", { direction: "outgoing" }),
    entry("3"),
  ]);

  const report = { ok: true, binary, nativeReply: direct !== undefined, cases, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
