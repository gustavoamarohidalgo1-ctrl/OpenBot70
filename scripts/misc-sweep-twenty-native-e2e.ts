import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureFailureNative, lowerCaseColorNative } from "../src/backend/agent/openbot-tool-router-native";
import { scriptUrlNative } from "../src/backend/browser-script-native";
import { operations as whatsappRenderOps } from "../src/backend/messaging/whatsapp/whatsapp-render-native";
import { thinkingLevelMapNative } from "../src/backend/pi-custom-endpoints-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-twenty-native-e2e");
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

push(
  results,
  "thinking-levels",
  thinkingLevelMapNative({ efforts: ["none", "low", "high", "max"], api: "openai-completions" }),
  { off: "none", minimal: null, low: "low", medium: null, high: "high", xhigh: null, max: "max" },
);
push(
  results,
  "thinking-levels-google",
  thinkingLevelMapNative({ efforts: ["xhigh", "max"], api: "google-generative-ai" }),
  { off: null, minimal: null, low: null, medium: null, high: null, xhigh: null, max: null },
);
push(
  results,
  "script-url",
  scriptUrlNative({
    href: "https://example.com/x",
    origin: "https://example.com",
    protocol: "https:",
    username: "",
    password: "",
    host: "example.com",
    hostname: "example.com",
    port: "",
    pathname: "/x",
    search: "",
    hash: "",
  }),
  JSON.stringify({
    href: "https://example.com/x",
    origin: "https://example.com",
    protocol: "https:",
    username: "",
    password: "",
    host: "example.com",
    hostname: "example.com",
    port: "",
    pathname: "/x",
    search: "",
    hash: "",
  }),
);
push(
  results,
  "contact-line-card",
  whatsappRenderOps.whatsAppContactLineNative({ cleanedName: "", cardName: "Ada", phonesJoin: "+1, +2" }),
  "[Contact: Ada +1, +2]",
);
push(
  results,
  "contact-line-cleaned",
  whatsappRenderOps.whatsAppContactLineNative({ cleanedName: "Bob", cardName: "Ada", phonesJoin: "" }),
  "[Contact: Bob]",
);
push(
  results,
  "contact-line-empty",
  whatsappRenderOps.whatsAppContactLineNative({ cleanedName: "", cardName: "", phonesJoin: "" }),
  "[Contact]",
);
push(results, "capture-failure", captureFailureNative("nope"), "nope");
push(results, "lowercase-color", lowerCaseColorNative("#AABBCC"), "#aabbcc");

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
  throw new Error(`${report.failed} misc sweep twenty case(s) differ. See ${join(outDir, "report.json")}`);
}
