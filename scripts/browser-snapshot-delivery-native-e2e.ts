import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { BrowserElement, BrowserSnapshot } from "@openbot/contracts/ipc";
import { elementBody, fullSnapshotPayload } from "../src/backend/browser-snapshot-delivery";
import {
  browserElementBodyNative,
  browserElementLinesNative,
  operations as browserSnapshotDeliveryOps,
} from "../src/backend/browser-snapshot-delivery-native";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("browser-snapshot-delivery", () =>
  resolve(import.meta.dirname, "../native/target/release"),
);

const lineBodyNative = (line: string, ref: string) =>
  callNative.select("text", { op: "lineBody", line, skipUnits: ref.length + 1 });

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-snapshot-delivery-native-e2e");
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

function makeElement(over: Partial<BrowserElement>): BrowserElement {
  return {
    ref: "e1",
    role: "button",
    name: "Save",
    description: "",
    tag: "button",
    value: null,
    states: [],
    disabled: false,
    bounds: null,
    frame: null,
    ...over,
  };
}

function bodyIs(over: Partial<BrowserElement>, expected: string): boolean {
  const element = makeElement(over);
  return browserElementBodyNative(element) === expected && elementBody(element) === expected;
}

record("body:button-tag-match", bodyIs({}, 'button "Save"'), true);
record("body:link-tag-match", bodyIs({ role: "link", tag: "a", name: "Home" }, 'link "Home"'), true);
record("body:textbox-input-match", bodyIs({ role: "textbox", tag: "input", name: "Name" }, 'textbox "Name"'), true);
record("body:textbox-textarea-match", bodyIs({ role: "textbox", tag: "textarea", name: "Bio" }, 'textbox "Bio"'), true);
record("body:role-tag-mismatch", bodyIs({ tag: "div", name: "X" }, 'button "X" <div>'), true);
record("body:null-role", bodyIs({ role: null, tag: "span", name: "Y" }, '"Y" <span>'), true);
record("body:empty-role", bodyIs({ role: "", tag: "span", name: "Y" }, '"Y" <span>'), true);
record("body:unknown-role", bodyIs({ role: "widget", tag: "section", name: "X" }, 'widget "X" <section>'), true);
record("body:value-set", bodyIs({ value: "abc" }, 'button "Save" value="abc"'), true);
record("body:value-empty", bodyIs({ value: "" }, 'button "Save" value=""'), true);
record("body:description", bodyIs({ description: "Hint" }, 'button "Save" description="Hint"'), true);
record("body:states-raw", bodyIs({ states: ["disabled", "checked"] }, 'button "Save" disabled checked'), true);
record("body:state-empty-token", bodyIs({ states: ["", "busy"] }, 'button "Save"  busy'), true);
record(
  "body:bounds-integers",
  bodyIs({ bounds: { x: 10, y: 20, width: 300, height: 40 } }, 'button "Save" bounds=10,20,300,40'),
  true,
);
record(
  "body:bounds-decimals",
  bodyIs({ bounds: { x: 1.5, y: 2.25, width: 3.125, height: 4 } }, 'button "Save" bounds=1.5,2.25,3.125,4'),
  true,
);
record(
  "body:bounds-zeros",
  bodyIs({ bounds: { x: -0, y: 0, width: 0, height: 12 } }, 'button "Save" bounds=0,0,0,12'),
  true,
);
record(
  "body:frame",
  bodyIs(
    { frame: { id: "f1", url: "https://example.test/page" } },
    'button "Save" frame=f1 frameUrl="https://example.test/page"',
  ),
  true,
);
record(
  "body:name-escaping",
  (() => {
    const element = makeElement({ name: 'Say "hi"\nbye\\end' });
    const native = browserElementBodyNative(element);
    return native !== undefined && native === elementBody(element) && native.includes('Say \\"hi\\"');
  })(),
  true,
);

{
  const table: Array<[string, string, boolean]> = [
    ["button", "button", true],
    ["button", "input", false],
    ["link", "a", true],
    ["link", "button", false],
    ["textbox", "input", true],
    ["textbox", "textarea", true],
    ["textbox", "select", false],
    ["searchbox", "input", true],
    ["combobox", "input", true],
    ["checkbox", "input", true],
    ["radio", "input", true],
    ["slider", "input", true],
    ["spinbutton", "input", true],
    ["spinbutton", "a", false],
    ["option", "option", true],
    ["option", "li", false],
    ["img", "img", true],
    ["img", "div", false],
  ];
  for (const [role, tag, match] of table) {
    const element = makeElement({ role, tag, name: "N" });
    const native = browserElementBodyNative(element);
    record(
      `table:${role}-${tag}`,
      native !== undefined && native === elementBody(element) && native.includes(`<${tag}>`) === !match,
      true,
    );
  }
}

function makeSnapshot(elements: BrowserElement[]): BrowserSnapshot {
  return {
    tabId: "tab-1",
    revision: 3,
    title: "Title",
    url: "https://example.test/",
    loading: false,
    viewport: { mode: "fill", width: 1280, height: 800, deviceScaleFactor: 1, preset: null },
    text: "page text",
    elements,
    truncated: false,
    focus: null,
    diagnostics: [],
    actions: [],
  };
}

{
  const first = makeElement({});
  const second = makeElement({ ref: "e2", role: null, tag: "span", name: "Y" });
  record(
    "lines:facade",
    JSON.stringify(browserElementLinesNative([first, second])) ===
      JSON.stringify(['e1 button "Save"', 'e2 "Y" <span>']),
    true,
  );
  const payload = fullSnapshotPayload(makeSnapshot([first, second]));
  record(
    "lines:full-payload-preserves-rest",
    JSON.stringify(payload.elements) === JSON.stringify(['e1 button "Save"', 'e2 "Y" <span>']) &&
      payload.tabId === "tab-1" &&
      payload.revision === 3 &&
      payload.title === "Title" &&
      payload.url === "https://example.test/" &&
      payload.text === "page text" &&
      payload.viewport.width === 1280,
    true,
  );
  record(
    "lines:empty",
    JSON.stringify(browserElementLinesNative([])) === "[]" &&
      JSON.stringify(fullSnapshotPayload(makeSnapshot([])).elements) === "[]",
    true,
  );
}

record(
  "invalid:nan-bounds-fallback",
  browserElementBodyNative(makeElement({ bounds: { x: Number.NaN, y: 0, width: 1, height: 1 } })) === undefined,
  false,
);
record(
  "invalid:huge-bounds-fallback",
  browserElementBodyNative(makeElement({ bounds: { x: 1e21, y: 0, width: 1, height: 1 } })) === undefined,
  false,
);
record(
  "invalid:huge-bounds-wired",
  elementBody(makeElement({ bounds: { x: 1e21, y: 0, width: 1, height: 1 } })).includes("bounds=1e+21"),
  false,
);

record("nonascii:name-fallback", browserElementBodyNative(makeElement({ name: "café" })) === undefined, false);
record("nonascii:wired-name", elementBody(makeElement({ name: "café" })) === 'button "café"', false);
record(
  "nonascii:frame-url-fallback",
  browserElementBodyNative(makeElement({ frame: { id: "f1", url: "https://example.test/café" } })) === undefined,
  false,
);

process.env.OPENBOT_BROWSER_SNAPSHOT_DELIVERY_DISABLED = "1";
record("disabled-env:facade-undefined", browserElementBodyNative(makeElement({})) === undefined, false);
record("disabled-env:wired-body", elementBody(makeElement({})) === 'button "Save"', false);
record(
  "disabled-env:wired-payload",
  JSON.stringify(fullSnapshotPayload(makeSnapshot([makeElement({})])).elements) ===
    JSON.stringify(['e1 button "Save"']),
  false,
);
delete process.env.OPENBOT_BROWSER_SNAPSHOT_DELIVERY_DISABLED;

record(
  "word-and-text-edits",
  JSON.stringify(
    browserSnapshotDeliveryOps.wordEditsNative({ before: ["a", "b", "c"], after: ["a", "x", "c"], limit: 600 }),
  ) ===
    '[{"kind":"same","word":"a"},{"kind":"removed","word":"b"},{"kind":"added","word":"x"},{"kind":"same","word":"c"}]' &&
    JSON.stringify(
      browserSnapshotDeliveryOps.textEditsNative({ before: "a b c", after: "a x c", contextWords: 6, maxEdits: 600 }),
    ) === '[{"before":"a","removed":"b","added":"x"}]' &&
    browserSnapshotDeliveryOps.elementKeyNative("7:abc:rest") === "abc:rest" &&
    browserSnapshotDeliveryOps.elementKeyNative("nocolon") === "nocolon" &&
    lineBodyNative("r1 body text", "r1") === "body text" &&
    browserSnapshotDeliveryOps.baseUsableNative({
      readerFull: false,
      hasBase: true,
      referenceFloor: 2,
      baseThreadId: "th1",
      readerThreadId: "th1",
      baseTurnId: "t1",
      readerTurnId: "t1",
      baseRevision: 3,
      snapshotRevision: 5,
      baseUrl: "https://x.test/",
      snapshotUrl: "https://x.test/",
    }) === true,
  true,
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
  throw new Error(`${report.failed} browser snapshot delivery case(s) differ. See ${join(outDir, "report.json")}`);
}
