import { deepStrictEqual } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as browserHostTabOps, publicElementNotesStateNative } from "../src/backend/browser-host-tab-native";
import {
  currentTabUrlDecision,
  elementNotesCount,
  hasHistoryEntryDecision,
  publicElementNotesState,
  restoredTitle,
  tabTitle,
} from "../src/backend/browser-host-tab-state";

const note = {
  id: "n1",
  text: "t",
  url: "https://x/",
  label: "l",
  selector: "#a",
  html: "<a>",
  elementText: "e",
  source: "s",
};

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-host-tab-native-e2e");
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
  process.env.OPENBOT_BROWSER_HOST_TAB_DISABLED = "1";
  try {
    return run();
  } finally {
    delete process.env.OPENBOT_BROWSER_HOST_TAB_DISABLED;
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
    name: "picking-notes",
    run: () => publicElementNotesState({ picking: true, labels: null, notes: [note], generation: 0 }, false),
    native: () => publicElementNotesStateNative({ picking: true, notes: [note] }, false),
  },
  {
    name: "notes-not-picking",
    run: () => publicElementNotesState({ picking: false, labels: null, notes: [note], generation: 0 }, false),
    native: () => publicElementNotesStateNative({ picking: false, notes: [note] }, false),
  },
  {
    name: "idle-empty",
    run: () => publicElementNotesState({ picking: false, labels: null, notes: [], generation: 0 }, false),
    native: () => publicElementNotesStateNative({ picking: false, notes: [] }, false) ?? undefined,
  },
  {
    name: "secret-hidden",
    run: () => publicElementNotesState({ picking: true, labels: null, notes: [note], generation: 0 }, true),
    native: () => publicElementNotesStateNative({ picking: true, notes: [note] }, true) ?? undefined,
  },
  {
    name: "absent-state",
    run: () => publicElementNotesState(undefined, false),
    native: () => publicElementNotesStateNative(null, false) ?? undefined,
  },
  {
    name: "title-sleeping",
    run: () => restoredTitle(true, "Sleeping title", "example.com"),
    native: () => browserHostTabOps.restoredTitleNative(true, "Sleeping title", "example.com"),
  },
  {
    name: "title-hostname",
    run: () => restoredTitle(true, undefined, "example.com"),
    native: () => browserHostTabOps.restoredTitleNative(true, null, "example.com"),
  },
  {
    name: "title-none",
    run: () => restoredTitle(true, "", null),
    native: () => browserHostTabOps.restoredTitleNative(true, "", null),
  },
  {
    name: "title-not-pending",
    run: () => restoredTitle(false, "Sleeping title", "example.com"),
    native: () => browserHostTabOps.restoredTitleNative(false, "Sleeping title", "example.com"),
  },
  {
    name: "url-persistable",
    run: () => currentTabUrlDecision("https://example.com/a", "https://example.com/", true),
    native: () => browserHostTabOps.currentTabUrlNative("https://example.com/a", "https://example.com/", true),
  },
  {
    name: "url-requested",
    run: () => currentTabUrlDecision("about:blank", "https://example.com/", false),
    native: () => browserHostTabOps.currentTabUrlNative("about:blank", "https://example.com/", false),
  },
  {
    name: "history-both",
    run: () => hasHistoryEntryDecision(true, "https://example.com/"),
    native: () => browserHostTabOps.hasHistoryEntryNative(true, "https://example.com/"),
  },
  {
    name: "history-no-url",
    run: () => hasHistoryEntryDecision(true, undefined),
    native: () => browserHostTabOps.hasHistoryEntryNative(true, null),
  },
  {
    name: "history-cannot-go",
    run: () => hasHistoryEntryDecision(false, "https://example.com/"),
    native: () => browserHostTabOps.hasHistoryEntryNative(false, "https://example.com/"),
  },
  {
    name: "title-secret",
    run: () => tabTitle(true, "Restored", "Scrubbed"),
    native: () => browserHostTabOps.tabTitleNative(true, "Restored", "Scrubbed"),
  },
  {
    name: "title-restored",
    run: () => tabTitle(false, "Restored", "Scrubbed"),
    native: () => browserHostTabOps.tabTitleNative(false, "Restored", "Scrubbed"),
  },
  {
    name: "title-scrubbed",
    run: () => tabTitle(false, null, "Scrubbed"),
    native: () => browserHostTabOps.tabTitleNative(false, null, "Scrubbed"),
  },
  {
    name: "title-default",
    run: () => tabTitle(false, "", ""),
    native: () => browserHostTabOps.tabTitleNative(false, "", ""),
  },
  {
    name: "notes-count-two",
    run: () => elementNotesCount([note, note]),
    native: () => browserHostTabOps.elementNotesCountNative([note, note]),
  },
  {
    name: "notes-count-empty",
    run: () => elementNotesCount([]),
    native: () => browserHostTabOps.elementNotesCountNative([]),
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
  throw new Error(`${report.failed} browser-host-tab-native-e2e case(s) differ. See ${join(outDir, "report.json")}`);
}
