import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BrowserElementPickerLabels } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  type BrowserElementPin,
  decodePickerEvents,
  pickerOpenScript,
  pickerPinsScript,
  pickerScript,
} from "../src/backend/browser-element-picker";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-element-picker-parity-e2e");

function libraryFile():
  | "openbot_browser_element_picker.dll"
  | "libopenbot_browser_element_picker.dylib"
  | "libopenbot_browser_element_picker.so" {
  if (process.platform === "win32") return "openbot_browser_element_picker.dll";
  if (process.platform === "darwin") return "libopenbot_browser_element_picker.dylib";
  return "libopenbot_browser_element_picker.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_BROWSER_ELEMENT_PICKER_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_BROWSER_ELEMENT_PICKER_DISABLED;
  const native = run();
  process.env.OPENBOT_BROWSER_ELEMENT_PICKER_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_BROWSER_ELEMENT_PICKER_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

function saveNote(overrides: DynamicRecord = {}): DynamicRecord {
  return {
    kind: "save",
    note: {
      id: "note-1",
      text: "  Hello element  ",
      label: "Label",
      selector: "#main > button",
      html: "<button>Hi</button>",
      elementText: "Hi",
      source: "page",
      ...overrides,
    },
  };
}

const CASES: readonly { readonly name: string; readonly value: unknown }[] = [
  { name: "not-array-null", value: null },
  { name: "not-array-string", value: "events" },
  { name: "not-array-object", value: { kind: "stop" } },
  { name: "empty-array", value: [] },
  {
    name: "garbage-and-stop",
    value: [null, 42, "x", { kind: "stop" }, { kind: "unknown" }, { foo: 1 }],
  },
  { name: "remove-valid", value: [{ kind: "remove", id: "abc-123" }] },
  { name: "remove-uppercase-id", value: [{ kind: "remove", id: "ABC" }] },
  { name: "remove-empty-id", value: [{ kind: "remove", id: "" }] },
  { name: "remove-long-id", value: [{ kind: "remove", id: "a".repeat(65) }] },
  { name: "remove-underscore-id", value: [{ kind: "remove", id: "a_b" }] },
  { name: "save-valid", value: [saveNote()] },
  { name: "save-text-blank", value: [saveNote({ text: "   " })] },
  { name: "save-text-nonstring", value: [saveNote({ text: 42 })] },
  { name: "save-selector-missing", value: [{ kind: "save", note: { id: "n1", text: "hi" } }] },
  { name: "save-selector-empty", value: [saveNote({ selector: "" })] },
  { name: "save-optional-fields-missing", value: [{ kind: "save", note: { id: "n1", text: "hi", selector: "#x" } }] },
  { name: "save-bad-id", value: [saveNote({ id: "Bad_Id" })] },
  {
    name: "save-long-fields-truncate",
    value: [
      saveNote({
        text: "t".repeat(2_100),
        label: "l".repeat(250),
        selector: "s".repeat(1_100),
        html: "h".repeat(1_100),
        elementText: "e".repeat(600),
        source: "r".repeat(600),
      }),
    ],
  },
  { name: "save-astral-long-gate", value: [saveNote({ text: "😀".repeat(1_100) })] },
  { name: "save-feff-gate", value: [saveNote({ text: "\uFEFFhello\uFEFF" })] },
  {
    name: "slice-first-100-entries",
    value: [...Array.from({ length: 100 }, () => ({ kind: "stop" })), { kind: "stop" }],
  },
  {
    name: "slice-before-filter-save-excluded",
    value: [...Array.from({ length: 100 }, () => null), saveNote()],
  },
];

const PIN_CASES: readonly { readonly name: string; readonly pins: readonly BrowserElementPin[] }[] = [
  { name: "pins-empty", pins: [] },
  { name: "pins-one", pins: [{ id: "n1", number: 1, text: "Hello", selector: "#a" }] },
  {
    name: "pins-special-chars",
    pins: [{ id: "n2", number: 2, text: 'Quote " and \n newline', selector: "div > .x\\y" }],
  },
  { name: "pins-unicode", pins: [{ id: "n3", number: 3, text: "café ☕", selector: "#café" }] },
  { name: "pins-float-number-gate", pins: [{ id: "n4", number: 1.5, text: "Float", selector: "#f" }] },
  { name: "pins-control-chars", pins: [{ id: "n5", number: 5, text: "tab\tbell\u0007", selector: "#c" }] },
];

const OPEN_CASES: readonly { readonly name: string; readonly id: string }[] = [
  { name: "open-plain", id: "abc-1" },
  { name: "open-empty", id: "" },
  { name: "open-quote-newline", id: 'a"b\nc' },
  { name: "open-unicode", id: "café-☕" },
  { name: "open-backslash", id: "a\\b" },
];

const LABELS: BrowserElementPickerLabels = {
  placeholder: "Add a note",
  add: "Add",
  save: "Save",
  remove: "Remove",
  close: "Close",
  parent: "Parent",
  openNote: "Open note",
};

const SCRIPT_CASES: readonly {
  readonly name: string;
  readonly labels: BrowserElementPickerLabels;
  readonly pins: readonly BrowserElementPin[];
}[] = [
  { name: "script-basic", labels: LABELS, pins: [] },
  {
    name: "script-one-pin",
    labels: LABELS,
    pins: [{ id: "n1", number: 1, text: "Hello", selector: "#a" }],
  },
  {
    name: "script-special-chars",
    labels: { ...LABELS, placeholder: 'Quote " and \n newline $' + "{notinterp}" },
    pins: [
      { id: "n2", number: 2, text: 'Quote " and \n newline $' + "{notinterp} </script>", selector: "div > .x\\y" },
    ],
  },
  {
    name: "script-unicode",
    labels: { ...LABELS, add: "Ajouter ☕" },
    pins: [{ id: "n3", number: 3, text: "café ☕", selector: "#café" }],
  },
  {
    name: "script-float-pin-gate",
    labels: LABELS,
    pins: [{ id: "n4", number: 1.5, text: "Float", selector: "#f" }],
  },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_BROWSER_ELEMENT_PICKER_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `browser element picker library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry.name, () => decodePickerEvents(entry.value));

  for (const entry of PIN_CASES) compare(entry.name, () => pickerPinsScript(entry.pins));
  for (const entry of OPEN_CASES) compare(entry.name, () => pickerOpenScript(entry.id));

  assert.equal(pickerOpenScript("x"), 'globalThis.__openbotPicker?.open("x")', "open fixture");
  assert.equal(
    pickerPinsScript([{ id: "n1", number: 1, text: "Hello", selector: "#a" }]),
    'globalThis.__openbotPicker?.setPins([{"id":"n1","number":1,"text":"Hello","selector":"#a"}])',
    "pins fixture",
  );
  for (const entry of SCRIPT_CASES) {
    compare(entry.name, () => pickerScript(entry.labels, entry.pins));
  }
  assert.ok(pickerScript(LABELS, []).startsWith("(() => {"), "script fixture start");
  assert.ok(pickerScript(LABELS, []).includes("globalThis.__openbotPicker"), "script fixture global");

  assert.deepEqual(decodePickerEvents([{ kind: "stop" }]), [{ kind: "stop" }], "stop fixture");
  const saved = decodePickerEvents([saveNote()]);
  assert.equal(saved?.[0]?.kind, "save", "save fixture kind");

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
