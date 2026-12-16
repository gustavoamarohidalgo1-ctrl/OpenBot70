import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { repairTargetNative, targetFormNative } from "../src/backend/browser-tool-input-native";

function repairTarget(value: unknown): DynamicRecord | undefined {
  const native = repairTargetNative(value);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function targetForm(value: unknown): DynamicRecord | undefined {
  const native = targetFormNative(value);

  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-target-form-native-e2e");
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

process.env.OPENBOT_BROWSER_TOOL_INPUT_DISABLED = "1";
const stringRef = targetForm("3:tab-main:42");
const stringRefLine = targetForm("3:tab-main:42 rest");
const stringCssPrefix = targetForm("css: .main > #x");
const stringRole = targetForm('button "Save now"');
const stringCss = targetForm("#plain-selector");
const recordRef = targetForm({ ref: "7:tab:9", extra: 1 });
const recordRefRevision = targetForm({ kind: "ref", ref: "7:tab:9 trailing" });
const recordCss = targetForm({ css: ".cls", other: true });
const recordSelector = targetForm({ selector: "#sel" });
const recordRole = targetForm({ kind: "role", role: "link", name: { name: "Home", exact: true } });
const recordPoint = targetForm({ x: 10, y: 20 });
const recordNone = targetForm({ foo: 1 });
const repaired = repairTarget("css: div.list >> nth=2");
const repairedPlain = repairTarget({ selector: "section article >> nth=0" });
delete process.env.OPENBOT_BROWSER_TOOL_INPUT_DISABLED;

push(results, "string-ref", targetFormNative("3:tab-main:42"), stringRef);
push(results, "string-ref-line", targetFormNative("3:tab-main:42 rest"), stringRefLine);
push(results, "string-css-prefix", targetFormNative("css: .main > #x"), stringCssPrefix);
push(results, "string-role", targetFormNative('button "Save now"'), stringRole);
push(results, "string-css", targetFormNative("#plain-selector"), stringCss);
push(results, "record-ref", targetFormNative({ ref: "7:tab:9", extra: 1 }), recordRef);
push(results, "record-ref-revision", targetFormNative({ kind: "ref", ref: "7:tab:9 trailing" }), recordRefRevision);
push(results, "record-css", targetFormNative({ css: ".cls", other: true }), recordCss);
push(results, "record-selector", targetFormNative({ selector: "#sel" }), recordSelector);
push(
  results,
  "record-role",
  targetFormNative({ kind: "role", role: "link", name: { name: "Home", exact: true } }),
  recordRole,
);
push(results, "record-point", targetFormNative({ x: 10, y: 20 }), recordPoint);
push(results, "record-none", targetFormNative({ foo: 1 }), recordNone);
push(results, "repair-nth", repairTargetNative("css: div.list >> nth=2"), repaired);
push(results, "repair-plain", repairTargetNative({ selector: "section article >> nth=0" }), repairedPlain);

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
  throw new Error(`${report.failed} browser target case(s) differ. See ${join(outDir, "report.json")}`);
}
