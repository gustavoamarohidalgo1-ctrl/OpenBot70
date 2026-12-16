import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpHelpersOps } from "../src/backend/acp-helpers-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-helpers-4-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const cases: { name: string; native: () => unknown; expected: unknown }[] = [
  {
    name: "failure-plain",
    native: () =>
      acpHelpersOps.failureTextNative({ isRequestError: false, text: "Error: boom", message: "", detail: null }),
    expected: "Error: boom",
  },
  {
    name: "failure-detail",
    native: () =>
      acpHelpersOps.failureTextNative({
        isRequestError: true,
        text: "Error: bad",
        message: "bad",
        detail: "details here",
      }),
    expected: "Error: bad: details here",
  },
  {
    name: "failure-detail-in-message",
    native: () =>
      acpHelpersOps.failureTextNative({
        isRequestError: true,
        text: "Error: bad details",
        message: "bad details",
        detail: "details",
      }),
    expected: "Error: bad details",
  },
  {
    name: "auth-code",
    native: () => acpHelpersOps.isAuthenticationErrorNative({ isAuthCode: true, classifyAuth: false, text: "x" }),
    expected: true,
  },
  {
    name: "auth-classify",
    native: () => acpHelpersOps.isAuthenticationErrorNative({ isAuthCode: false, classifyAuth: true, text: "x" }),
    expected: true,
  },
  {
    name: "auth-apikey",
    native: () =>
      acpHelpersOps.isAuthenticationErrorNative({ isAuthCode: false, classifyAuth: false, text: "API key not valid" }),
    expected: true,
  },
  {
    name: "auth-none",
    native: () => acpHelpersOps.isAuthenticationErrorNative({ isAuthCode: false, classifyAuth: false, text: "other" }),
    expected: false,
  },
  { name: "cause-raw", native: () => acpHelpersOps.textCauseNative("network", "unknown"), expected: "network" },
  { name: "cause-classified", native: () => acpHelpersOps.textCauseNative("unknown", "timeout"), expected: "timeout" },
  { name: "empty-null", native: () => acpHelpersOps.isEmptyToolInputNative(true, false, 0), expected: true },
  { name: "empty-record", native: () => acpHelpersOps.isEmptyToolInputNative(false, true, 0), expected: true },
  { name: "empty-nonempty", native: () => acpHelpersOps.isEmptyToolInputNative(false, true, 2), expected: false },
  { name: "content-id", native: () => acpHelpersOps.contentMessageIdNative(true, "msg-1"), expected: "msg-1" },
  { name: "content-missing", native: () => acpHelpersOps.contentMessageIdNative(false, null), expected: "" },
  { name: "content-empty", native: () => acpHelpersOps.contentMessageIdNative(true, ""), expected: "" },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  const native = entry.native();
  results.push({ name: entry.name, pass: native === entry.expected, nativeUsed: native !== undefined });
}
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
  throw new Error(`${report.failed} acp helpers 4 case(s) differ. See ${join(outDir, "report.json")}`);
}
