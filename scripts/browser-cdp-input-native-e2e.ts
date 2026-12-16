import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  modifierKeyCode,
  modifierMask,
  namedKey,
  printableKeyCode,
  textKeyParams,
} from "../src/backend/browser-cdp-input";
import {
  layoutModifierKeyCodeNative,
  layoutNamedKeyNative,
  layoutPrintableKeyCodeNative,
  layoutTextKeyParamsNative,
  modifierKeyCodeNative,
  modifierMaskNative,
  namedKeyNative,
  normalizeModifierNative,
  printableKeyCodeNative,
  shiftedLetterNative,
  textKeyParamsNative,
} from "../src/backend/browser-cdp-input-native";
import { nativeAdapter } from "../src/backend/native-request";

const callNative = nativeAdapter("browser-cdp-input", () => resolve(import.meta.dirname, "../native/target/release"));

function finiteCode(text: string | null | undefined): number | null | undefined {
  if (text === undefined || text === null) return text;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function macNativeVirtualKeyCodeNative(key: string, platform: string): number | null | undefined {
  return finiteCode(callNative.api.macVirtualKeyCode(key, platform));
}

function macNativeVirtualKeyCode(key: string, platform: string): number | undefined {
  const native = macNativeVirtualKeyCodeNative(key, platform);
  if (native === null) return undefined;
  if (native !== undefined) return native;
  return platform === "darwin" ? { ArrowUp: 126, ArrowDown: 125, Home: 115 }[key] : undefined;
}

function normalizeModifier(value: string): string | null {
  const native = normalizeModifierNative(value);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

function shiftedLetter(key: string): string | undefined {
  const native = shiftedLetterNative(key);
  if (native === null) return undefined;
  if (native !== undefined) return native;
  return /^[a-z]$/i.test(key) ? key.toUpperCase() : undefined;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-cdp-input-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(results, "normalize-modifier", normalizeModifierNative("ctrl"), normalizeModifier("ctrl"));
push(results, "normalize-modifier-null", normalizeModifierNative("bogus"), normalizeModifier("bogus"));
push(results, "modifier-mask", modifierMaskNative(["ctrl", "shift", "Alt"]), modifierMask(["ctrl", "shift", "Alt"]));
push(results, "shifted-letter", shiftedLetterNative("a"), shiftedLetter("a"));
push(results, "shifted-letter-null", shiftedLetterNative("7"), shiftedLetter("7") ?? null);
push(
  results,
  "mac-code",
  macNativeVirtualKeyCodeNative("ArrowUp", "darwin"),
  macNativeVirtualKeyCode("ArrowUp", "darwin"),
);
push(
  results,
  "mac-code-other",
  macNativeVirtualKeyCodeNative("ArrowUp", "linux"),
  macNativeVirtualKeyCode("ArrowUp", "linux") ?? null,
);

const aliases = {
  enter: ["Enter", "Enter", 13, "\r"],
  control: ["Control", "ControlLeft", 17],
  arrowup: ["ArrowUp", "ArrowUp", 38],
};
push(results, "modifier-key-code", modifierKeyCodeNative("control", aliases), modifierKeyCode("control"));
push(
  results,
  "named-key-enter",
  parsed(namedKeyNative({ key: "Enter", platform: "darwin", aliases })),
  namedKey("Enter"),
);
push(
  results,
  "named-key-miss",
  parsed(namedKeyNative({ key: "enter", platform: "darwin", aliases })),
  namedKey("enter"),
);

const usKeys = [
  { char: "a", code: "KeyA", keyCode: 65, shift: false },
  { char: "A", code: "KeyA", keyCode: 65, shift: true },
  { char: "!", code: "Digit1", keyCode: 49, shift: true },
];
const physicalCodes = [
  { code: "KeyA", keyCode: 65 },
  { code: "Digit1", keyCode: 49 },
  { code: "Numpad1", keyCode: 97 },
];
push(
  results,
  "printable-key-code",
  printableKeyCodeNative({ key: "a", code: "KeyA", usKeys, physicalCodes }),
  printableKeyCode("a", "KeyA"),
);
push(
  results,
  "printable-key-code-physical",
  printableKeyCodeNative({ key: "1", code: "Numpad1", usKeys, physicalCodes }),
  printableKeyCode("1", "Numpad1"),
);
push(
  results,
  "text-key-params",
  parsed(textKeyParamsNative({ character: "A", usKeys, shiftModifier: 8 })),
  textKeyParams("A"),
);
push(
  results,
  "text-key-params-unknown",
  parsed(textKeyParamsNative({ character: "\u00e9", usKeys, shiftModifier: 8 })),
  textKeyParams("\u00e9"),
);

push(results, "layout-letter-ignores-physical", layoutPrintableKeyCodeNative("z", "KeyQ"), 90);
push(results, "layout-numpad", layoutPrintableKeyCodeNative("1", "Numpad1"), 97);
push(results, "layout-symbol-without-code", layoutPrintableKeyCodeNative("!", ""), null);
push(results, "layout-emoji", layoutTextKeyParamsNative("🌍", 8), { code: "Unidentified" });
push(results, "layout-punctuation", layoutTextKeyParamsNative("?", 8), {
  code: "Slash",
  windowsVirtualKeyCode: 191,
  modifiers: 8,
});
push(results, "layout-modifier", layoutModifierKeyCodeNative("MeTa"), 91);
push(results, "layout-unmapped-modifier", layoutModifierKeyCodeNative("fn"), null);
push(results, "layout-mac-arrow", layoutNamedKeyNative("ArrowUp", "darwin"), {
  windowsVirtualKeyCode: 38,
  nativeVirtualKeyCode: 126,
});
push(results, "layout-linux-arrow", layoutNamedKeyNative("ArrowUp", "linux"), { windowsVirtualKeyCode: 38 });
push(results, "layout-function-key", layoutNamedKeyNative("F24", "win32"), { windowsVirtualKeyCode: 135 });
push(results, "layout-enter", layoutNamedKeyNative("Enter", "linux"), { windowsVirtualKeyCode: 13, text: "\r" });
push(results, "custom-alias", modifierKeyCodeNative("control", { control: ["Control", "ControlLeft", 42] }), 42);
push(
  results,
  "custom-physical",
  printableKeyCodeNative({ key: "1", code: "Numpad1", usKeys, physicalCodes: [{ code: "Numpad1", keyCode: 42 }] }),
  42,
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
  throw new Error(`${report.failed} browser cdp input case(s) differ. See ${join(outDir, "report.json")}`);
}
