import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { refusedSessionNative, requestNative } from "../src/backend/agent/thread-items-native";
import type { NativeRecord } from "../src/backend/native-request";

function toolProgressTextNative(input: NativeRecord<"ToolProgressTextInput">) {
  return requestNative.decode("toolProgressTextNative", { op: "toolProgress", ...input });
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "thread-items-2-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const baseProgress = {
  isToolItem: true,
  completed: false,
  status: null,
  descriptor: "toolcall read_file",
  serverComputerUse: false,
  computerUseName: "computer-use",
  openBot: null,
  skill: null,
  browser: null,
  description: null,
  label: null,
  isShell: false,
};
const results: CaseResult[] = [];
function checkCode(name: string, native: { code: string } | undefined, expected: string): void {
  results.push({ name, pass: native?.code === expected, nativeUsed: native !== undefined });
}
checkCode("progress-not-tool", toolProgressTextNative({ ...baseProgress, isToolItem: false }), "none");
checkCode("progress-failed", toolProgressTextNative({ ...baseProgress, completed: true, status: "failed" }), "failed");
checkCode("progress-computer", toolProgressTextNative({ ...baseProgress, serverComputerUse: true }), "computerActing");
checkCode("progress-openbot", toolProgressTextNative({ ...baseProgress, openBot: "remember" }), "memoriesUpdating");
checkCode(
  "progress-openbot-done",
  toolProgressTextNative({ ...baseProgress, openBot: "remember", completed: true }),
  "resultProgress",
);
checkCode("progress-skill", toolProgressTextNative({ ...baseProgress, skill: "pdf" }), "skillUsing");
checkCode("progress-browser", toolProgressTextNative({ ...baseProgress, browser: "navigate" }), "browserProgress");
checkCode(
  "progress-description",
  toolProgressTextNative({ ...baseProgress, description: "reading docs" }),
  "description",
);
checkCode(
  "progress-read",
  toolProgressTextNative({ ...baseProgress, descriptor: "toolcall file_read" }),
  "informationGathering",
);
checkCode(
  "progress-shell",
  toolProgressTextNative({ ...baseProgress, descriptor: "toolcall run", isShell: true }),
  "commandRunningUnnamed",
);
const refusalBase = {
  provider: "codex",
  imageLimitRepeated: false,
  foreign: false,
  blankHistory: false,
  codexUnstored: false,
  codexBare: false,
  codexAudio: false,
  imageTooSmall: false,
  imageTooLarge: false,
  imageCount: false,
  imageUnreadable: false,
  bodyLimit: false,
  opencodeUnreadable: false,
  turnLimit: false,
  rejectedOpenCode: false,
  refusedOpenCodeInput: false,
  rejectedAntigravity: false,
  antigravityHistory: false,
  stuckAcp: false,
  failedCompaction: false,
  museMcp: false,
  missingClaude: false,
  missingOpenCode: false,
  claudeOverflow: false,
  piOverflow: false,
};
function checkRefusal(name: string, fields: Partial<typeof refusalBase>, expected: string): void {
  const native = refusedSessionNative({ ...refusalBase, ...fields });
  results.push({ name, pass: native === expected, nativeUsed: native !== undefined });
}
checkRefusal("refusal-none", {}, "");
checkRefusal("refusal-foreign", { foreign: true }, "foreignReasoning");
checkRefusal("refusal-order", { foreign: true, turnLimit: true }, "foreignReasoning");
checkRefusal("refusal-image-count", { imageCount: true }, "imageCount");
checkRefusal("refusal-image-count-repeated", { imageCount: true, imageLimitRepeated: true }, "imageCountRepeated");
checkRefusal("refusal-opencode-unreadable-other-provider", { opencodeUnreadable: true }, "");
checkRefusal(
  "refusal-opencode-unreadable",
  { provider: "opencode", opencodeUnreadable: true },
  "opencodeUnreadableContent",
);
checkRefusal("refusal-pi-overflow", { piOverflow: true }, "requestTooLarge");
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
  throw new Error(`${report.failed} thread items 2 case(s) differ. See ${join(outDir, "report.json")}`);
}
