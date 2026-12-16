import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type BrowserContextMenuParams,
  browserContextMenuItems,
  type ChatContextMenuParams,
  chatContextMenuItems,
  isBrowserViewShortcut,
  isCloseBrowserTabShortcut,
  isCollapseBrowserShortcut,
  isGlobalSearchShortcut,
  isSelectAllShortcut,
  isToggleDevToolsShortcut,
} from "../src/backend/browser-shortcuts";
import { shortcutNative } from "../src/backend/browser-shortcuts-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-shortcuts-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_BROWSER_SHORTCUTS_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_BROWSER_SHORTCUTS_DISABLED;
  const native = run();
  process.env.OPENBOT_BROWSER_SHORTCUTS_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_BROWSER_SHORTCUTS_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

interface ShortcutCase {
  readonly type?: string;
  readonly key: string;
  readonly control?: boolean;
  readonly meta?: boolean;
  readonly alt?: boolean;
  readonly shift?: boolean;
  readonly mac?: boolean;
}

function shortcutInput(entry: ShortcutCase) {
  return {
    type: entry.type ?? "keyDown",
    key: entry.key,
    control: entry.control ?? false,
    meta: entry.meta ?? false,
    alt: entry.alt ?? false,
    shift: entry.shift ?? false,
  };
}

const shortcutCases: readonly ShortcutCase[] = [
  { key: "Escape" },
  { key: "escape" },
  { key: "Escape", shift: true },
  { key: "w", control: true },
  { key: "W", meta: true },
  { key: "w", control: true, shift: true },
  { key: "k", meta: true },
  { key: "K", control: true, alt: true },
  { key: "a", control: true },
  { key: "Tab", control: true },
  { key: "Tab", control: true, meta: true },
  { key: "PageUp", control: true, shift: true },
  { key: "PageDown", control: true, shift: true },
  { key: "t", meta: true, mac: true },
  { key: "t", control: true },
  { key: "w", meta: true, mac: true },
  { key: "1", meta: true, mac: true },
  { key: "0", meta: true, mac: true },
  { key: "[", control: true },
  { key: "ArrowLeft", meta: true, alt: true, mac: true },
  { key: "ArrowLeft", meta: true, alt: true },
  { key: "ArrowRight", control: true, alt: true },
  { key: "F12" },
  { key: "f12", control: true },
  { key: "i", control: true, alt: true },
  { key: "i", control: true, shift: true },
  { key: "i", control: true, alt: true, shift: true },
  { key: "Escape", type: "keyUp" },
];
for (const [index, entry] of shortcutCases.entries()) {
  const input = shortcutInput(entry);
  compare(`collapse-${index}`, () => isCollapseBrowserShortcut(input));
  compare(`close-tab-${index}`, () => isCloseBrowserTabShortcut(input));
  compare(`global-search-${index}`, () => isGlobalSearchShortcut(input));
  compare(`select-all-${index}`, () => isSelectAllShortcut(input));
  compare(`dev-tools-${index}`, () => isToggleDevToolsShortcut(input));
  compare(`view-${index}`, () => isBrowserViewShortcut(input, entry.mac ?? false));
}

function chatParams(partial: Partial<ChatContextMenuParams>): ChatContextMenuParams {
  return {
    selectionText: "",
    isEditable: false,
    linkURL: "",
    mediaType: "",
    hasImageContents: false,
    misspelledWord: "",
    dictionarySuggestions: [],
    editFlags: {
      canUndo: false,
      canRedo: false,
      canCut: false,
      canCopy: false,
      canPaste: false,
      canDelete: false,
      canSelectAll: false,
    },
    pasteAndMatchStyle: false,
    ...partial,
  };
}

const allFlags = {
  canUndo: true,
  canRedo: false,
  canCut: true,
  canCopy: true,
  canPaste: false,
  canDelete: true,
  canSelectAll: false,
};

const chatCases: ChatContextMenuParams[] = [
  chatParams({ isEditable: true, editFlags: allFlags, pasteAndMatchStyle: true }),
  chatParams({ isEditable: true, editFlags: allFlags }),
  chatParams({
    isEditable: true,
    editFlags: allFlags,
    misspelledWord: "teh",
    dictionarySuggestions: ["the", "teh"],
    linkURL: "https://example.com",
  }),
  chatParams({ isEditable: true, editFlags: allFlags, misspelledWord: "teh" }),
  chatParams({ selectionText: "hello" }),
  chatParams({ selectionText: "   " }),
  chatParams({ selectionText: "hi", linkURL: "https://x.test", mediaType: "image", hasImageContents: true }),
  chatParams({ mediaType: "image", hasImageContents: false, selectionText: "hi" }),
  chatParams({ linkURL: "https://x.test" }),
  chatParams({ selectionText: "café" }),
];
for (const [index, params] of chatCases.entries()) {
  compare(`chat-menu-${index}`, () => chatContextMenuItems(params));
}

function browserParams(partial: Partial<BrowserContextMenuParams>): BrowserContextMenuParams {
  return {
    selectionText: "",
    isEditable: false,
    linkURL: "",
    srcURL: "",
    mediaType: "",
    ...partial,
  };
}

const browserCases: BrowserContextMenuParams[] = [
  browserParams({}),
  browserParams({ selectionText: "hi", isEditable: true }),
  browserParams({ selectionText: "hi" }),
  browserParams({ isEditable: true }),
  browserParams({ linkURL: "https://x.test", srcURL: "https://x.test/i.png", mediaType: "image" }),
  browserParams({ srcURL: "https://x.test/i.png", mediaType: "video", selectionText: "s" }),
  browserParams({ selectionText: "  " }),
];
for (const [index, params] of browserCases.entries()) {
  compare(`browser-menu-${index}`, () => browserContextMenuItems(params));
}

delete process.env.OPENBOT_BROWSER_SHORTCUTS_DISABLED;
results.push({
  name: "direct-shortcut",
  pass:
    shortcutNative("collapse", shortcutInput({ key: "Escape" }), false) === true &&
    shortcutNative("collapse", shortcutInput({ key: "escape" }), false) === false &&
    shortcutNative("view", shortcutInput({ key: "t", meta: true }), true) === true,
});
process.env.OPENBOT_BROWSER_SHORTCUTS_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass: shortcutNative("collapse", shortcutInput({ key: "Escape" }), false) === undefined,
});
delete process.env.OPENBOT_BROWSER_SHORTCUTS_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} browser-shortcuts case(s) differ. See ${join(outDir, "report.json")}`);
}
