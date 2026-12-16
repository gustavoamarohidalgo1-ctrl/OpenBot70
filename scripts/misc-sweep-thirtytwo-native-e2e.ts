import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as mcpToolsOps } from "../src/backend/agent/mcp-tools-native";
import { actionPathsNative, localPathsNative } from "../src/backend/agent/thread-file-history-native";
import { operations as whatsappRenderOps } from "../src/backend/messaging/whatsapp/whatsapp-render-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-thirtytwo-native-e2e");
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
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(results, "inline-heading", whatsappRenderOps.whatsAppInlineLineNative("# Hello *world*"), "*Hello _world_*");
push(
  results,
  "inline-link",
  whatsappRenderOps.whatsAppInlineLineNative("see [docs](https://x.dev) now"),
  "see docs (https://x.dev) now",
);
push(results, "inline-bold", whatsappRenderOps.whatsAppInlineLineNative("a **bold** b"), "a *bold* b");
push(results, "inline-code", whatsappRenderOps.whatsAppInlineLineNative("run `npm *x*` ok"), "run `npm *x*` ok");
push(results, "inline-bullet", whatsappRenderOps.whatsAppInlineLineNative("* item one"), "• item one");
push(results, "inline-strike", whatsappRenderOps.whatsAppInlineLineNative("~~gone~~ ok"), "~gone~ ok");
push(
  results,
  "server-moves-stdio",
  mcpToolsOps.serverMovesNative({
    savedTransport: "stdio",
    nextTransport: "stdio",
    commandEq: true,
    workingDirectoryEq: true,
    savedArgs: ["a"],
    nextArgs: ["a", "b"],
    savedUrl: "",
    nextUrl: "",
    savedUrlOk: false,
    nextUrlOk: false,
    savedOrigin: "",
    nextOrigin: "",
  }),
  true,
);
push(
  results,
  "server-moves-http-same-origin",
  mcpToolsOps.serverMovesNative({
    savedTransport: "http",
    nextTransport: "http",
    commandEq: true,
    workingDirectoryEq: true,
    savedArgs: [],
    nextArgs: [],
    savedUrl: "https://a.dev/mcp?x=1",
    nextUrl: "https://a.dev/other",
    savedUrlOk: true,
    nextUrlOk: true,
    savedOrigin: "https://a.dev",
    nextOrigin: "https://a.dev",
  }),
  false,
);
push(
  results,
  "address-without-query",
  mcpToolsOps.addressWithoutQueryNative({
    parseOk: true,
    origin: "https://a.dev",
    pathname: "/mcp",
    rawUrl: "https://a.dev/mcp?x=1",
  }),
  "https://a.dev/mcp",
);
push(
  results,
  "server-target-http",
  mcpToolsOps.serverTargetNative({ isHttp: true, address: "https://a.dev/mcp", line: "" }),
  "https://a.dev/mcp",
);
push(
  results,
  "server-target-stdio",
  mcpToolsOps.serverTargetNative({ isHttp: false, address: "", line: "node server.js --flag" }),
  "node server.js --flag",
);
push(
  results,
  "action-paths",
  actionPathsNative([
    { path: "/abs/file.txt", joined: "/abs/file.txt", keep: true },
    { path: null, joined: "", keep: false },
    { path: "rel.txt", joined: "/work/rel.txt", keep: true },
  ]),
  ["/abs/file.txt", "/work/rel.txt"],
);
push(
  results,
  "local-paths",
  localPathsNative([
    { expanded: "/home/u/a.txt", keep: true },
    { expanded: "relative.txt", keep: false },
    { expanded: "/home/u/*.log", keep: false },
  ]),
  ["/home/u/a.txt"],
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
  throw new Error(`${report.failed} misc sweep thirtytwo case(s) differ. See ${join(outDir, "report.json")}`);
}
