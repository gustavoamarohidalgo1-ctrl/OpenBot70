import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_PROVIDERS, agentProviderName } from "@openbot/contracts/ipc";
import { isFixedSourceText, matchingSourceKeys, sourceText } from "@openbot/i18n/source";
import { chatFailureReasonNative } from "../src/backend/chat-failure-reason-native";
import { chatFailureReason } from "../src/backend/messaging/messaging-types";

const outDir = join(import.meta.dir, "..", ".openbot-build", "chat-failure-reason-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const expiredText = sourceText("error.provider.signInExpired", { provider: agentProviderName(AGENT_PROVIDERS[0]) });
const fixedErrorText = sourceText("error.agent.accessLocalOnly");

interface Case {
  readonly name: string;
  readonly error: string | null;
}

const cases: Case[] = [
  { name: "expired", error: expiredText },
  { name: "fixed-error", error: fixedErrorText },
  { name: "plain", error: "some random failure" },
  { name: "null-error", error: null },
  { name: "empty-error", error: "" },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_CHAT_FAILURE_REASON_DISABLED = "1";
  const expected = chatFailureReason(entry.error);
  delete process.env.OPENBOT_CHAT_FAILURE_REASON_DISABLED;
  const nativeRaw =
    entry.error === null || entry.error === ""
      ? undefined
      : chatFailureReasonNative({
          error: entry.error,
          isFixed: isFixedSourceText(entry.error),
          hasErrorKey: matchingSourceKeys(entry.error).some((key) => key.startsWith("error.")),
          signInExpired: AGENT_PROVIDERS.some(
            (provider) =>
              entry.error === sourceText("error.provider.signInExpired", { provider: agentProviderName(provider) }),
          ),
        });
  const native = nativeRaw === undefined ? undefined : nativeRaw === "" ? null : nativeRaw;
  const wired = chatFailureReason(entry.error);
  process.env.OPENBOT_CHAT_FAILURE_REASON_DISABLED = "1";
  const fallback = chatFailureReason(entry.error);
  delete process.env.OPENBOT_CHAT_FAILURE_REASON_DISABLED;
  const pass = wired === expected && fallback === expected && (native === undefined || native === expected);
  results.push({ name: entry.name, pass, nativeUsed: nativeRaw !== undefined });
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
  throw new Error(`${report.failed} chat failure reason case(s) differ. See ${join(outDir, "report.json")}`);
}
