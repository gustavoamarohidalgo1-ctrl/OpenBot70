import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { CODEX_UNFIT_SKILLS, codexPromptSettings } from "../src/backend/agent/codex-prompt-settings";
import { codexPromptSettingsNative } from "../src/backend/agent/codex-prompt-settings-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "codex-prompt-settings-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

interface SettingsCase {
  readonly name: string;
  readonly read: DynamicRecord | null;
  readonly nativeExpected: boolean;
}

const cases: SettingsCase[] = [
  { name: "null-read", read: null, nativeExpected: true },
  { name: "empty-read", read: {}, nativeExpected: true },
  {
    name: "reasoning-summary-present",
    read: { config: { model_reasoning_summary: "low" } },
    nativeExpected: true,
  },
  {
    name: "reasoning-summary-nonstring",
    read: { config: { model_reasoning_summary: true } },
    nativeExpected: true,
  },
  {
    name: "config-not-record",
    read: { config: "junk" },
    nativeExpected: true,
  },
  {
    name: "own-entries-plus-unfit",
    read: {
      config: {
        skills: {
          config: [
            { name: "openai-docs", enabled: true, path: "/skills/openai-docs/SKILL.md" },
            { name: "custom", path: "/skills/custom/SKILL.md" },
          ],
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "folder-match-absolute",
    read: {
      config: {
        skills: {
          config: [{ name: "other", path: "/x/visualize/SKILL.md" }],
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "folder-match-relative",
    read: {
      config: {
        skills: {
          config: [{ name: "other", path: "visualize/SKILL.md" }],
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "folder-match-root-file",
    read: {
      config: {
        skills: {
          config: [{ name: "other", path: "/SKILL.md" }],
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "folder-trailing-slash-path",
    read: {
      config: {
        skills: {
          config: [{ name: "other", path: "/skills/visualize/" }],
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "bare-filename-path",
    read: {
      config: {
        skills: {
          config: [{ name: "other", path: "SKILL.md" }],
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "all-unfit-covered-by-name",
    read: {
      config: {
        model_reasoning_summary: "high",
        skills: {
          config: CODEX_UNFIT_SKILLS.map((name) => ({ name })),
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "empty-own-config",
    read: { config: { skills: { config: [] } } },
    nativeExpected: true,
  },
  {
    name: "own-config-not-array",
    read: { config: { skills: { config: "junk" } } },
    nativeExpected: true,
  },
  {
    name: "non-record-entries-filtered",
    read: {
      config: {
        skills: {
          config: ["junk", 42, null, { name: "work-pets:pets", path: 42 }],
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "windows-shaped-paths-posix",
    read: {
      config: {
        skills: {
          config: [{ name: "other", path: "C:\\skills\\visualize\\SKILL.md" }],
        },
      },
    },
    nativeExpected: true,
  },
  {
    name: "nonascii-fallback",
    read: {
      config: {
        skills: {
          config: [{ name: "café-skill", path: "/skills/café/SKILL.md" }],
        },
      },
    },
    nativeExpected: false,
  },
];

for (const entry of cases) {
  process.env.OPENBOT_CODEX_PROMPT_SETTINGS_DISABLED = "1";
  const expected = codexPromptSettings(entry.read);
  delete process.env.OPENBOT_CODEX_PROMPT_SETTINGS_DISABLED;
  const native = codexPromptSettingsNative(entry.read, CODEX_UNFIT_SKILLS);
  record(
    entry.name,
    same(codexPromptSettings(entry.read), expected) &&
      (entry.nativeExpected ? same(native, expected) : native === undefined),
    native !== undefined,
  );
}

const nullCheck = codexPromptSettingsNative(null, CODEX_UNFIT_SKILLS);
record(
  "direct:null-read",
  same(nullCheck, { "features.tool_suggest": false, "features.recommended_plugins": false }),
  nullCheck !== undefined,
);
const emptyCheck = codexPromptSettingsNative({}, CODEX_UNFIT_SKILLS);
record(
  "direct:empty-read",
  same(emptyCheck, {
    "features.tool_suggest": false,
    "features.recommended_plugins": false,
    model_reasoning_summary: "auto",
    "skills.config": CODEX_UNFIT_SKILLS.map((name) => ({ name, enabled: false })),
  }),
  emptyCheck !== undefined,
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
  throw new Error(`${report.failed} codex prompt settings case(s) differ. See ${join(outDir, "report.json")}`);
}
