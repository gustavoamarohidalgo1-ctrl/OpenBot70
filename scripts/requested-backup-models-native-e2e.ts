import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { AgentSettingsRefused } from "../src/backend/agent/agent-settings-refused";
import { nativeAdapter } from "../src/backend/native-request";

const { requestedBackupModelsAllNative } = nativeAdapter("agent/requested-backup-models").api;

type BackupRequestInput = {
  request: { automatic?: boolean; order?: unknown } | null;
  own: { provider: string; model: string; providerAccountId?: string };
  items: Array<Record<string, unknown>>;
};
function requestedBackupModelsDecision(input: BackupRequestInput) {
  const native = requestedBackupModelsAllNative({
    requestPresent: input.request !== null,
    automatic: input.request?.automatic ?? false,
    own: {
      provider: input.own.provider,
      model: input.own.model,
      ...(input.own.providerAccountId ? { providerAccountId: input.own.providerAccountId } : {}),
    },
    items: input.items,
  });
  if (native !== undefined) {
    if (native === null) return null;
    if (typeof native.errorProvider === "string") {
      throw new AgentSettingsRefused(
        sourceText("error.provider.accountNotFound", {
          provider: native.errorProvider,
        }),
      );
    }
    return JSON.parse(JSON.stringify(native));
  }
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "requested-backup-models-native-e2e");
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

function withDisabled<T>(run: () => T): T {
  process.env.OPENBOT_REQUESTED_BACKUP_MODELS_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_REQUESTED_BACKUP_MODELS_DISABLED;
  }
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
    name: "backup-basic",
    run: () =>
      requestedBackupModelsDecision({
        request: {
          automatic: false,
          order: [
            {
              provider: "claude",
              model: "sonnet",
              providerAccountId: undefined,
              reasoningEffort: undefined,
            },
          ],
        },
        own: { provider: "codex", model: "gpt-5" },
        items: [
          {
            accountErrorProvider: null,
            keptSaved: null,
            choice: { provider: "claude", model: "sonnet" },
          },
        ],
      }),
    native: () =>
      requestedBackupModelsAllNative({
        requestPresent: true,
        automatic: false,
        own: { provider: "codex", model: "gpt-5" },
        items: [
          {
            accountErrorProvider: null,
            keptSaved: null,
            choice: { provider: "claude", model: "sonnet" },
          },
        ],
      }),
  },
  {
    name: "backup-null-request",
    run: () =>
      requestedBackupModelsDecision({
        request: null,
        own: { provider: "codex", model: "gpt-5" },
        items: [],
      }),
    native: () =>
      requestedBackupModelsAllNative({
        requestPresent: false,
        automatic: false,
        own: { provider: "codex", model: "gpt-5" },
        items: [],
      }),
  },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  const expected = withDisabled(() => entry.run());
  const native = entry.native();
  const wired = entry.run();
  const fallback = withDisabled(() => entry.run());
  const pass = matches(wired, expected) && matches(fallback, expected) && matches(native, expected);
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
    `${report.failed} requested-backup-models-native-e2e case(s) differ. See ${join(outDir, "report.json")}`,
  );
}
