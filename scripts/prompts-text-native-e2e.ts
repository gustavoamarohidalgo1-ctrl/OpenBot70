import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  approvalPermissions,
  browserTakeoverError,
  commandText,
  elicitationConsentQuestion,
  mcpSignInPage,
  mcpSignInPageQuestion,
  quoted,
} from "../src/backend/agent/prompts";
import {
  approvalPermissionsNative,
  browserTakeoverErrorNative,
  browserTakeoverNotesNative,
  commandTextNative,
  completedTakeoverNextNative,
  elicitationConsentQuestionNative,
  elicitationOptionLabelNative,
  elicitationServerNameNative,
  isElicitationOptionAnswerNative,
  mcpSignInPageNative,
  mcpSignInPageQuestionNative,
  promptQuestionDetailNative,
  quotedNative,
} from "../src/backend/agent/prompts-native";
import { nativeDocument } from "../src/backend/native-request";

const TAKEOVER_SIGN_IN_MISSING_NEXT =
  "No sign-in came from the user's own device. Take a fresh snapshot. If the page still asks for a sign-in, tell the user in one short sentence that this site accepts only a sign-in from the OpenBot desktop app on their computer, then call request_takeover with reason sign-in-blocked once more so that they can answer the card there. If this result comes again, do not ask again: tell the user and end your turn.";
const TAKEOVER_SIGN_IN_UNCHECKED_NEXT =
  "OpenBot cannot tell if the site accepted this sign-in. Take a fresh snapshot. If the page still asks for a sign-in, tell the user in one short sentence that the site did not accept the sign-in, and wait for the user. Otherwise continue the task.";

function completedTakeoverNext(signInMissing: boolean, signInUnchecked: boolean) {
  const native = completedTakeoverNextNative.from(
    signInMissing,
    signInUnchecked,
    TAKEOVER_SIGN_IN_MISSING_NEXT,
    TAKEOVER_SIGN_IN_UNCHECKED_NEXT,
  );
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const TAKEOVER_PAGE_RELOADED =
  "The page did not answer because a script on it kept running, so OpenBot reloaded it before the user took over. Values that were on the page before the reload are gone.";

function browserTakeoverNotes(
  vault: string | undefined,
  vaultSkipped: string | undefined,
  signInMissing: boolean,
  secureInputFailed: string | undefined,
  pageReloaded: boolean,
) {
  const native = browserTakeoverNotesNative({
    vault,
    vaultSkipped,
    signInMissing,
    secureInputFailed,
    pageReloaded,
    pageReloadedText: TAKEOVER_PAGE_RELOADED,
  });
  const decoded = nativeDocument<Record<string, string>>("object", native);
  if (decoded !== undefined) return decoded;
  throw new Error("Native operation is unavailable.");
}

const CODEX_APPS_MCP_SERVER_NAME = "codex_apps";

function elicitationServerName(params: unknown): string | null {
  const native = elicitationServerNameNative(params, CODEX_APPS_MCP_SERVER_NAME);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function promptQuestionDetail(question: DynamicRecord): { detail?: string } {
  const native = promptQuestionDetailNative.document<{ detail?: string }>(
    "object",
    question,
    INPUT_LIMITS.promptQuestion,
  );
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function isElicitationOptionAnswer(text: string, answer: string | undefined): boolean {
  const native = isElicitationOptionAnswerNative(text, answer, INPUT_LIMITS.promptOptionLabel);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const elicitationOptionLabel = (text: string) =>
  elicitationOptionLabelNative(text, INPUT_LIMITS.promptOptionLabel) ?? text.slice(0, INPUT_LIMITS.promptOptionLabel);

const outDir = join(import.meta.dir, "..", ".openbot-build", "prompts-text-native-e2e");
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

push(
  results,
  "option-label",
  elicitationOptionLabelNative("x".repeat(200), INPUT_LIMITS.promptOptionLabel),
  elicitationOptionLabel("x".repeat(200)),
);
push(
  results,
  "option-answer",
  isElicitationOptionAnswerNative("short", "short", INPUT_LIMITS.promptOptionLabel),
  isElicitationOptionAnswer("short", "short"),
);
push(
  results,
  "command-text",
  commandTextNative({ command: ["git", "status"] }),
  commandText({ command: ["git", "status"] }),
);
push(results, "command-text-null", commandTextNative({ command: 5 }), commandText({ command: 5 }));
push(
  results,
  "question-detail",
  parsed(promptQuestionDetailNative({ detail: "  spaced detail  " }, INPUT_LIMITS.promptQuestion)),
  promptQuestionDetail({ detail: "  spaced detail  " }),
);

const consentParams = { message: "  Plugin wants access  ", _meta: { persist: ["always"] } };
push(
  results,
  "consent-question",
  elicitationConsentQuestionNative(consentParams, "acme_plugin"),
  elicitationConsentQuestion(consentParams, "acme_plugin"),
);

const pageParams = { url: "https://example.com/sign-in?next=/home", message: "Sign in please" };
push(results, "sign-in-page", parsed(mcpSignInPageNative(pageParams)), mcpSignInPage(pageParams));
const page = mcpSignInPage(pageParams);
if (page) {
  push(
    results,
    "sign-in-question",
    mcpSignInPageQuestionNative(pageParams, "acme"),
    mcpSignInPageQuestion(pageParams, "acme"),
  );
}

push(
  results,
  "server-name",
  elicitationServerNameNative({ serverName: "openbot_acme" }, "codex_apps"),
  elicitationServerName({ serverName: "openbot_acme" }),
);
push(results, "quoted", quotedNative("line1\nline2"), quoted("line1\nline2"));

push(
  results,
  "takeover-notes",
  parsed(
    browserTakeoverNotesNative({
      vault: "saved entry",
      vaultSkipped: undefined,
      signInMissing: true,
      secureInputFailed: "timed out",
      pageReloaded: true,
      pageReloadedText:
        "The page did not answer because a script on it kept running, so OpenBot reloaded it before the user took over. Values that were on the page before the reload are gone.",
    }),
  ),
  browserTakeoverNotes("saved entry", undefined, true, "timed out", true),
);
push(
  results,
  "takeover-next",
  completedTakeoverNextNative({
    signInMissing: false,
    signInUnchecked: true,
    missingText:
      "No sign-in came from the user's own device. Take a fresh snapshot. If the page still asks for a sign-in, tell the user in one short sentence that this site accepts only a sign-in from the OpenBot desktop app on their computer, then call request_takeover with reason sign-in-blocked once more so that they can answer the card there. If this result comes again, do not ask again: tell the user and end your turn.",
    uncheckedText:
      "OpenBot cannot tell if the site accepted this sign-in. Take a fresh snapshot. If the page still asks for a sign-in, tell the user in one short sentence that the site did not accept the sign-in, and wait for the user. Otherwise continue the task.",
  }),
  completedTakeoverNext(false, true),
);
push(results, "takeover-error", parsed(browserTakeoverErrorNative("boom")), browserTakeoverError("boom"));
push(
  results,
  "approval-permissions",
  parsed(
    approvalPermissionsNative({
      permissions: {
        fileSystem: { read: ["/tmp", 5], write: ["/work"] },
        network: { enabled: true },
      },
    }),
  ),
  approvalPermissions({
    permissions: {
      fileSystem: { read: ["/tmp", 5], write: ["/work"] },
      network: { enabled: true },
    },
  }),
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
  throw new Error(`${report.failed} prompts text case(s) differ. See ${join(outDir, "report.json")}`);
}
