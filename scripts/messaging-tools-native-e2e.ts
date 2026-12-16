import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boundedHistory } from "../src/backend/messaging/messaging-tools";
import {
  boundedHistoryNative,
  historyFilterNative,
  type MessagingHistoryMessageNative,
  operations as messagingToolsOps,
} from "../src/backend/messaging/messaging-tools-native";
import type { ContextEntry, InboundFile } from "../src/backend/messaging/messaging-types";

const outDir = join(import.meta.dir, "..", ".openbot-build", "messaging-tools-native-e2e");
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

function inboundFile(name: string, path?: string): InboundFile {
  return {
    id: `id-${name}`,
    name,
    mimeType: "text/plain",
    size: 1,
    url: "file:///tmp/file",
    ...(path === undefined ? {} : { path }),
  };
}

function entry(id: string, text: string, over: Partial<ContextEntry> = {}): ContextEntry {
  return { id, authorName: "Ada", text, sentAt: "2026-01-01T00:00:00.000Z", ...over };
}

function expected(id: string, text: string, extra: Pick<MessagingHistoryMessageNative, "files" | "direction"> = {}) {
  return { id, author: "Ada", sentAt: "2026-01-01T00:00:00.000Z", text, ...extra };
}

function same(messages: readonly ContextEntry[], expectedValue: unknown): boolean {
  return JSON.stringify(boundedHistoryNative(messages)) === JSON.stringify(expectedValue);
}

record("empty:native", same([], []), true);
record("plain:order", same([entry("1", "one"), entry("2", "two")], [expected("1", "one"), expected("2", "two")]), true);
record("truncate:over-limit", same([entry("1", "x".repeat(2_500))], [expected("1", `${"x".repeat(2_000)}…`)]), true);
record("truncate:at-limit-kept", same([entry("1", "y".repeat(2_000))], [expected("1", "y".repeat(2_000))]), true);
record(
  "files:mapped-with-and-without-path",
  same(
    [entry("1", "one", { files: [inboundFile("a.txt", "/tmp/a.txt"), inboundFile("b.txt")] })],
    [expected("1", "one", { files: [{ name: "a.txt", path: "/tmp/a.txt" }, { name: "b.txt" }] })],
  ),
  true,
);
record(
  "files:empty-omitted-and-empty-path-omitted",
  same(
    [entry("1", "one", { files: [] }), entry("2", "two", { files: [inboundFile("a.txt", "")] })],
    [expected("1", "one"), expected("2", "two", { files: [{ name: "a.txt" }] })],
  ),
  true,
);
record(
  "direction:included",
  same([entry("1", "one", { direction: "outgoing" })], [expected("1", "one", { direction: "outgoing" })]),
  true,
);

{
  const many = Array.from({ length: 13 }, (_unused, index) => entry(String(index + 1), "x".repeat(2_500)));
  const native = boundedHistoryNative(many);
  record(
    "budget:break-excludes-crossing-and-stops",
    JSON.stringify(native?.map((message) => message.id)) ===
      JSON.stringify(["3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13"]),
    true,
  );
  record("budget:wired-agrees", JSON.stringify(boundedHistory(many)) === JSON.stringify(native), true);
}

{
  const newest = entry("n", "z".repeat(2_000));
  const olderAtLimit = entry("o", "z".repeat(2_000), { files: [inboundFile("f".repeat(19_977))] });
  const atLimit = boundedHistoryNative([olderAtLimit, newest]);
  record(
    "budget:exact-limit-included",
    JSON.stringify(atLimit?.map((message) => message.id)) === '["o","n"]' &&
      JSON.stringify(atLimit) === JSON.stringify(boundedHistory([olderAtLimit, newest])),
    true,
  );
  const olderOverLimit = entry("o", "z".repeat(2_000), { files: [inboundFile("f".repeat(19_978))] });
  const overLimit = boundedHistoryNative([olderOverLimit, newest]);
  record("budget:one-over-excluded", JSON.stringify(overLimit?.map((message) => message.id)) === '["n"]', true);
}

record(
  "wired:plain",
  JSON.stringify(boundedHistory([entry("1", "one")])) === JSON.stringify([expected("1", "one")]),
  true,
);
record(
  "wired:truncation-length",
  (boundedHistory([entry("1", "x".repeat(2_500))])[0]?.text.length ?? 0) === 2_001,
  true,
);

{
  const bad = Object.assign(entry("1", "one"), { text: 123 });
  record("invalid:text-fallback", boundedHistoryNative([bad]) === undefined, false);
}

record("nonascii:text-fallback", boundedHistoryNative([entry("1", "café")]) === undefined, false);
record("nonascii:wired-text-kept", boundedHistory([entry("1", "café")])[0]?.text === "café", false);
record(
  "nonascii:author-fallback",
  boundedHistoryNative([entry("1", "one", { authorName: "café" })]) === undefined,
  false,
);

process.env.OPENBOT_MESSAGING_TOOLS_DISABLED = "1";
record("disabled-env:facade-undefined", boundedHistoryNative([entry("1", "one")]) === undefined, false);
record(
  "disabled-env:wired-fallback",
  JSON.stringify(boundedHistory([entry("1", "one")])) === JSON.stringify([expected("1", "one")]),
  false,
);
delete process.env.OPENBOT_MESSAGING_TOOLS_DISABLED;

record(
  "outbound-filter-invalid",
  messagingToolsOps.isOutboundCallNative({
    tool: "messaging_post",
    inSet: true,
    hasConnection: false,
    hasPlace: false,
  }) === true &&
    messagingToolsOps.isOutboundCallNative({
      tool: "messaging_history",
      inSet: false,
      hasConnection: true,
      hasPlace: false,
    }) === true &&
    messagingToolsOps.isOutboundCallNative({
      tool: "messaging_history",
      inSet: false,
      hasConnection: false,
      hasPlace: false,
    }) === false &&
    JSON.stringify(historyFilterNative({ query: "cats", beforeIso: "2026-01-01T00:00:00.000Z" })) ===
      '{"query":"cats","before":"2026-01-01T00:00:00.000Z"}' &&
    messagingToolsOps.invalidToolErrorNative({
      issues: [
        { code: "unrecognized_keys", keys: ["foo", "bar"], path: [], message: "unused" },
        { code: "invalid_type", keys: [], path: ["limit"], message: "Expected number" },
      ],
      unknownKeys: "unknown argument.",
    }) === "Remove foo, bar: unknown argument. limit: Expected number Correct the arguments and retry.",
  true,
);

const failed = results.filter((entryResult) => !entryResult.pass);
const report = {
  total: results.length,
  failed: failed.length,
  nativeUsed: results.filter((entryResult) => entryResult.nativeUsed).length,
  cases: results,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(
  `${JSON.stringify({ total: report.total, failed: report.failed, nativeUsed: report.nativeUsed }, null, 2)}\n`,
);
if (report.failed > 0) {
  throw new Error(`${report.failed} messaging tools case(s) differ. See ${join(outDir, "report.json")}`);
}
