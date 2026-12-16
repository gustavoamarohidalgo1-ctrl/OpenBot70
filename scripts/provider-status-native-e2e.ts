import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentProviderStatus } from "@openbot/contracts/ipc";
import { providerFailureStatus, setProviderStatus, updateProviderStatus } from "../src/backend/agent/provider-status";
import { providerFailureStatusNative, setProviderStatusNative } from "../src/backend/agent/provider-status-native";
import { CodexCliError } from "../src/backend/cli";
import { ProviderSignInError } from "../src/backend/provider-client-effects";

const outDir = join(import.meta.dir, "..", ".openbot-build", "provider-status-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_PROVIDER_STATUS_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_PROVIDER_STATUS_DISABLED;
  const native = run();
  process.env.OPENBOT_PROVIDER_STATUS_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_PROVIDER_STATUS_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

function status(id: AgentProviderIdShim, extra: Partial<AgentProviderStatus> = {}): AgentProviderStatus {
  return { id, state: "available", version: "1.0", message: null, ...extra };
}

type AgentProviderIdShim = AgentProviderStatus["id"];

compare("failure-signin", () =>
  providerFailureStatus("codex", new ProviderSignInError({ message: "sign in please" }), "2.0"),
);
compare("failure-codex-timeout", () => providerFailureStatus("codex", new CodexCliError("slow", "timeout"), "2.0"));
compare("failure-codex-outdated", () =>
  providerFailureStatus("claude", new CodexCliError("old binary", "outdated"), undefined),
);
compare("failure-codex-missing-codex-provider", () =>
  providerFailureStatus("codex", new CodexCliError("gone", "missing"), "2.0"),
);
compare("failure-codex-missing-claude-provider", () =>
  providerFailureStatus("claude", new CodexCliError("gone", "missing"), "2.0"),
);
compare("failure-codex-missing-grok-provider", () =>
  providerFailureStatus("grok", new CodexCliError("gone", "missing"), "2.0"),
);
compare("failure-codex-invalid", () => providerFailureStatus("claude", new CodexCliError("bad", "invalid"), null));
compare("failure-generic-error", () => providerFailureStatus("opencode", new Error("kaput"), "3.1"));
compare("failure-thrown-string", () => providerFailureStatus("opencode", "boom", undefined));
compare("failure-thrown-number", () => providerFailureStatus("opencode", 42, "1"));
compare("failure-thrown-null", () => providerFailureStatus("opencode", null, "1"));

compare("set-empty-push", () => {
  const statuses: AgentProviderStatus[] = [];
  setProviderStatus(statuses, "codex", { state: "available", version: "1.0", message: null });
  return statuses;
});
compare("set-replace-drops-old-fields", () => {
  const statuses: AgentProviderStatus[] = [status("codex", { email: "a@example.com", off: true }), status("claude")];
  setProviderStatus(statuses, "codex", { state: "error", version: null, message: "down" });
  return statuses;
});
compare("set-append-second", () => {
  const statuses: AgentProviderStatus[] = [status("codex")];
  setProviderStatus(statuses, "grok", { state: "checking", version: null, message: null });
  return statuses;
});
compare("update-undefined", () =>
  updateProviderStatus(undefined, "claude", { state: "sign-in-required", version: null, message: "login" }),
);
compare("update-existing-clone", () => {
  const input: AgentProviderStatus[] = [
    status("codex", { accounts: undefined }),
    status("claude", { state: "error", version: null, message: "x" }),
  ];
  const result = updateProviderStatus(input, "codex", { state: "outdated", version: "0.9", message: "old" });
  const first = result[0];
  if (first) first.message = "mutated";
  return { result, input };
});

delete process.env.OPENBOT_PROVIDER_STATUS_DISABLED;
results.push({
  name: "direct-failure-facade",
  pass:
    providerFailureStatusNative({
      isSignIn: false,
      isCodex: true,
      codexCode: "missing",
      provider: "grok",
      version: "1.0",
      message: "gone",
    })?.state === "not-installed",
});
results.push({
  name: "direct-set-facade",
  pass: setProviderStatusNative([], "codex", { state: "available", version: "1.0", message: null })?.length === 1,
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} provider-status case(s) differ. See ${join(outDir, "report.json")}`);
}
