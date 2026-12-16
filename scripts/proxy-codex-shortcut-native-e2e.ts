import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { shortcutPlanNative } from "../src/backend/browser-cdp-input-native";
import { operations as browserProxyParseOps } from "../src/backend/browser-proxy-parse-native";
import { operations as codexDaemonOps } from "../src/backend/codex-daemon-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "proxy-codex-shortcut-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(results, "parse-port-ok", browserProxyParseOps.parsePortNative("8080"), 8080);
push(results, "parse-port-bad", browserProxyParseOps.parsePortNative("99999"), null);
push(results, "parse-port-alpha", browserProxyParseOps.parsePortNative("80x"), null);
push(results, "parse-authority-host", browserProxyParseOps.parseAuthorityNative("example.com:443", null), {
  host: "example.com",
  port: 443,
});
push(results, "parse-authority-default", browserProxyParseOps.parseAuthorityNative("example.com", 80), {
  host: "example.com",
  port: 80,
});
push(results, "parse-authority-v6", browserProxyParseOps.parseAuthorityNative("[::1]:9000", null), {
  host: "::1",
  port: 9000,
});
push(results, "parse-authority-bad", browserProxyParseOps.parseAuthorityNative("bad host:80", null), null);
push(
  results,
  "ipv6-words",
  browserProxyParseOps.ipv6WordsNative("2001:db8::192.168.0.1"),
  [8193, 3512, 0, 0, 0, 0, 49320, 1],
);
push(results, "ipv6-words-bad", browserProxyParseOps.ipv6WordsNative("2001:::1"), null);
push(
  results,
  "address-refused",
  browserProxyParseOps.addressRefusedResponseNative(sourceText("error.backend.browserProxyComputerLocalAddress")),
  `HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(sourceText("error.backend.browserProxyComputerLocalAddress"))}\r\nConnection: close\r\n\r\n${sourceText("error.backend.browserProxyComputerLocalAddress")}`,
);

push(results, "is-daemon-failure", codexDaemonOps.isDaemonFailureNative({ kind: "busy", message: "busy" }), true);
push(results, "is-daemon-failure-bad", codexDaemonOps.isDaemonFailureNative({ kind: 3, message: "busy" }), false);
push(
  results,
  "map-daemon-busy",
  codexDaemonOps.mapDaemonFailureNative({ isError: false, isDaemonFailure: true, kind: "busy", message: "busy" }),
  "busy",
);
push(
  results,
  "map-daemon-app-server",
  codexDaemonOps.mapDaemonFailureNative({ isError: false, isDaemonFailure: true, kind: "appServer", message: "boom" }),
  "appServer",
);
push(
  results,
  "map-daemon-plain",
  codexDaemonOps.mapDaemonFailureNative({ isError: true, isDaemonFailure: false, kind: null, message: "" }),
  "error",
);
push(
  results,
  "resolve-codex-binary",
  codexDaemonOps.resolveCodexDaemonBinaryNative(false, [
    { path: "/missing/codex", exists: false },
    { path: "/found/codex", exists: true },
  ]),
  "/found/codex",
);

push(
  results,
  "shortcut-control-t",
  parsed(
    shortcutPlanNative({
      shortcut: "Control+T",
      parts: ["Control", "T"],
      modifierResults: ["Control"],
      keyInfo: { key: "t", code: "KeyT" },
      keyText: null,
      keyIsSingle: true,
      shiftedLetter: "T",
      modifiers: 2,
      shiftModifier: 8,
    }),
  ),
  { modifierNames: ["Control"], keyInfo: { key: "t", code: "KeyT" }, modifiers: 2, character: "T" },
);
push(
  results,
  "shortcut-empty",
  shortcutPlanNative({
    shortcut: "",
    parts: [],
    modifierResults: [],
    keyInfo: null,
    keyText: null,
    keyIsSingle: false,
    shiftedLetter: null,
    modifiers: 0,
    shiftModifier: 8,
  }),
  "error:Invalid browser shortcut.",
);
push(
  results,
  "shortcut-bad-modifier",
  shortcutPlanNative({
    shortcut: "Bogus+T",
    parts: ["Bogus", "T"],
    modifierResults: [null],
    keyInfo: { key: "t", code: "KeyT" },
    keyText: null,
    keyIsSingle: true,
    shiftedLetter: "T",
    modifiers: 0,
    shiftModifier: 8,
  }),
  "error:Invalid browser shortcut: Bogus+T",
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
  throw new Error(`${report.failed} proxy/codex/shortcut case(s) differ. See ${join(outDir, "report.json")}`);
}
