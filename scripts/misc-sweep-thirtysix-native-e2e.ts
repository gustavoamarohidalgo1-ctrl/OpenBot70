import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as acpSignInOps } from "../src/backend/acp-sign-in-native";
import { operations as browserPolicyOps } from "../src/backend/browser-policy-native";
import { operations as mailboxStoreOps } from "../src/backend/mailbox-store-native";
import { operations as workflowWalkTextOps } from "../src/backend/workflows/workflow-walk-text-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-thirtysix-native-e2e");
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
  "add-conversation-entries",
  mailboxStoreOps.addConversationEntriesNative({
    agentIds: ["a1", "a2"],
    entries: [{ entry: 1 }, null],
  }),
  [["a1", { entry: 1 }]],
);
push(
  results,
  "google-chooser-kept",
  acpSignInOps.withGoogleAccountChooserNative({
    prompts: ["select_account"],
    chooser: "select_account",
    silent: "none",
    href: "https://accounts.google.com/?prompt=select_account",
    cleaned: "https://accounts.google.com/?prompt=select_account+select_account",
  }),
  "https://accounts.google.com/?prompt=select_account",
);
push(
  results,
  "google-chooser-added",
  acpSignInOps.withGoogleAccountChooserNative({
    prompts: [],
    chooser: "select_account",
    silent: "none",
    href: "https://accounts.google.com/",
    cleaned: "https://accounts.google.com/?prompt=select_account",
  }),
  "https://accounts.google.com/?prompt=select_account",
);
push(results, "delegated-result", acpSignInOps.delegatedResultNative(true, { token: "t" }), { token: "t" });
push(results, "output-error-gone", workflowWalkTextOps.outputErrorNative("gone"), "connectionOff");
push(results, "output-error-other", workflowWalkTextOps.outputErrorNative("weird"), "uncertain");
push(results, "output-error-null", workflowWalkTextOps.outputErrorNative(null), "uncertain");
push(
  results,
  "diagnostic-url",
  browserPolicyOps.diagnosticUrlNative({ parseOk: true, cleaned: "https://example.com/page", limit: 10 }),
  "https://ex",
);
push(
  results,
  "diagnostic-url-bad",
  browserPolicyOps.diagnosticUrlNative({ parseOk: false, cleaned: "", limit: 10 }),
  null,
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
  throw new Error(`${report.failed} misc sweep thirtysix case(s) differ. See ${join(outDir, "report.json")}`);
}
