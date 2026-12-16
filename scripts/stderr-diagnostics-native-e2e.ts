import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDiagnosticStream } from "../src/backend/stderr-diagnostics";
import {
  type DiagnosticPushState,
  pushDiagnosticNative,
  shortenDiagnosticNative,
  stripAnsiNative,
} from "../src/backend/stderr-diagnostics-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "stderr-diagnostics-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];
const ESC = String.fromCharCode(27);

function runStream(chunks: readonly string[], limit?: number): string[] {
  const messages: string[] = [];
  const stream = createDiagnosticStream({
    redact: (value: string) => value.split("SECRET").join("[x]"),
    emit: (message: string) => messages.push(message),
    ...(limit === undefined ? {} : { limit }),
  });
  for (const chunk of chunks) stream.push(chunk);
  stream.flush();
  return messages;
}

function compare(name: string, chunks: readonly string[], limit?: number): void {
  process.env.OPENBOT_STDERR_DIAGNOSTICS_DISABLED = "1";
  const expected = runStream(chunks, limit);
  delete process.env.OPENBOT_STDERR_DIAGNOSTICS_DISABLED;
  const native = runStream(chunks, limit);
  process.env.OPENBOT_STDERR_DIAGNOSTICS_DISABLED = "1";
  const fallback = runStream(chunks, limit);
  delete process.env.OPENBOT_STDERR_DIAGNOSTICS_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

function chunked(text: string, size: number): string[] {
  const parts: string[] = [];
  for (let index = 0; index < text.length; index += size) parts.push(text.slice(index, index + size));
  return parts;
}

const dump = [
  "Error handling request {",
  "  jsonrpc: '2.0',",
  "  id: 3,",
  "  method: 'session/prompt',",
  "  params: { sessionId: 'abc', text: 'it is {open' }",
  "} {",
  "  code: -32603,",
  "  message: 'Internal error',",
  "  data: { details: '401 Unauthorized' }",
  "}",
].join("\n");

compare("two-chunk-json-secret", ['ERROR request failed: {"headers":{"X-Tenant":"', 'SECRET"}}\n']);
compare("multiline-payload", ['ERROR {"headers":\n{"X-Tenant":"SECRET"},"message":"request failed"}\nplain line\n']);
compare("undecided-wait", ["ERROR {", '\n"headers":\n{"X-Tenant":"SECRET"},"message":"request failed"}\n']);
compare("bracket-no-payload", ["the agent wrote {\nand then stopped\n"]);
compare("inspect-dump", [dump.slice(0, 30), `${dump.slice(30)}\nnext line\nError: can't {connect\n`]);
compare("complete-records-held-rest", ['first line\nsecond line\n{"apiKey":"SECRET"', "}\n"]);
compare("flush-partial", ["the agent stopped"]);
compare(
  "overflow-limit",
  ['ERROR request failed: {"headers":{"X-Tenant":"', 'SECRET"},"message":"request failed"}\nplain line\n'],
  32,
);
compare("overflow-flush", ['ERROR request failed: {"headers":{"X-Tenant":"', 'SECRET"},"message":"request'], 32);
compare("ansi-colors", [
  `${ESC}[2m2026-09-14T08:28:39.022673Z${ESC}[0m ${ESC}[31mERROR${ESC}[0m ${ESC}[3mname${ESC}[0m${ESC}[2m=${ESC}[0m"BatchSpanProcessor.ExporterError"\n`,
  `${ESC}[3mapiKey${ESC}[0m${ESC}[2m=${ESC}[0mSECRET\n`,
]);
compare("ansi-split-escape", [`abc${ESC}`, `[31mred${ESC}]0;title${String.fromCharCode(7)}plain\n`]);
compare("long-unterminated", [`ERROR {"headers":${"\n".repeat(60000)}`]);
compare("escape-split-in-string", ['{"x":"a\\', '"} still string"}\n']);
compare("backtick-inspect", chunked("Error handling request {\n  text: `a } b`,\n  id: 1\n}\nnext\n", 7));
compare("crlf-lines", chunked("line one\r\nline two\r\n", 3));
compare("pretty-json-chunked", chunked('ERROR {\n  "a": 1,\n  "b": [1, 2]\n}\nnext\n', 5));

const initialState: DiagnosticPushState = {
  pending: "",
  cursor: 0,
  depth: 0,
  inString: false,
  escaped: false,
  inspect: false,
  quote: '"',
  undecided: null,
  dropping: false,
};
delete process.env.OPENBOT_STDERR_DIAGNOSTICS_DISABLED;
const direct = pushDiagnosticNative(initialState, "hello\n", 65536);
results.push({
  name: "direct-push-facade",
  pass: direct !== undefined && direct.pending === "" && direct.emitted.length === 1 && direct.emitted[0] === "hello",
});
results.push({
  name: "direct-push-nonascii-gated",
  pass: pushDiagnosticNative(initialState, "café\n", 65536) === undefined,
});
results.push({
  name: "direct-push-invalid-cursor",
  pass: pushDiagnosticNative({ ...initialState, pending: "ab", cursor: 9 }, "x\n", 100) === undefined,
});

results.push({
  name: "shorten-and-strip-ansi",
  pass:
    shortenDiagnosticNative("abcdef", 3) === "abc" &&
    shortenDiagnosticNative("ab", 2000) === "ab" &&
    stripAnsiNative(`${ESC}[31mred${ESC}[0m plain`) === "red plain" &&
    stripAnsiNative(`${ESC}]8;;http://example.com${ESC}\\link${ESC}]8;;${ESC}\\`) === "link",
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} stderr-diagnostics case(s) differ. See ${join(outDir, "report.json")}`);
}
