import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createNativeRequest } from "../src/backend/native-request";

const { messagingPromptTextNative } = createNativeRequest("openbot_messaging_prompt_builder", "utf8_fixed").operations(
  "messaging/messaging-prompt-builder",
);

const messagingPromptTextDecision = (input: Parameters<typeof messagingPromptTextNative>[0]) => {
  const native = messagingPromptTextNative(input);
  if (native === undefined) throw new Error("Native operation is unavailable.");
  return native;
};

import { messagingPromptTextAllNative } from "../src/backend/messaging/messaging-prompt-text-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "messaging-prompt-text-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly run: () => unknown;
  readonly native: () => unknown;
}

function matches(actual: unknown, expected: unknown): boolean {
  try {
    deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

const cases: Case[] = [
  {
    name: "prompt-owner",
    run: () =>
      messagingPromptTextDecision({
        platform: "slack",
        workspaceName: null,
        isDirect: true,
        fromOwner: true,
        postsAsOwner: false,
        place: "general",
        authorName: "Owner",
        authorId: "u1",
        mentioned: false,
        everyMessage: false,
        text: "hello",
        context: [],
        replyTo: null,
        skippedFiles: [],
        memories: [],
        guidanceRead: true,
      }),
    native: () =>
      messagingPromptTextAllNative({
        platformName: "Slack",
        workspace: "Slack workspace",
        conversation: "in a thread",
        ownChat: null,
        workspaceName: null,
        fromOwner: true,
        isDirect: true,
        place: "general",
        directPlace: "",
        authorName: "Owner",
        authorId: "u1",
        postsAsOwner: false,
        guidanceRead: true,
        guidanceLines: [],
        contextLines: [],
        replyTo: null,
        replyCharacters: 0,
        everyMessage: false,
        mentioned: false,
        text: "hello",
        skippedFiles: [],
        quietAnswer: "NO_REPLY",
      }),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const native = entry.native();
  const wired = entry.run();
  const pass = matches(wired, native);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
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
  throw new Error(
    `${report.failed} messaging-prompt-text-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
