import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  axValue,
  type CdpResult,
  clamp,
  exceptionDescription,
  frameIds,
  isFiniteNumber,
  isFrameGone,
  isSessionGone,
  numberValue,
  stringValue,
} from "../src/backend/browser-cdp-values";
import {
  operations as browserCdpValuesOps,
  operations as browserNative,
} from "../src/backend/browser-cdp-values-native";
import { browserFailure } from "../src/backend/browser-effects";

function textMatches(actual: string, expected: string, exact = false): boolean {
  const native = browserNative.textMatchesNative(actual, expected, exact);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-cdp-values-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function attempt(run: () => unknown): string {
  try {
    return JSON.stringify(run()) ?? "undefined";
  } catch (error) {
    return `threw:${error instanceof Error ? error.name : String(error)}`;
  }
}

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_BROWSER_CDP_VALUES_DISABLED = "1";
  const expected = attempt(run);
  delete process.env.OPENBOT_BROWSER_CDP_VALUES_DISABLED;
  const native = attempt(run);
  process.env.OPENBOT_BROWSER_CDP_VALUES_DISABLED = "1";
  const fallback = attempt(run);
  delete process.env.OPENBOT_BROWSER_CDP_VALUES_DISABLED;
  const pass = expected === native && expected === fallback;
  results.push({ name, pass });
}

const treeCases: CdpResult[] = [
  {
    frameTree: {
      frame: { id: "root" },
      childFrames: [{ frame: { id: "a" }, childFrames: [{ frame: { id: "b" } }] }, { frame: { id: "c" } }],
    },
  },
  {},
  { frameTree: null },
  { frameTree: { frame: { id: "only" }, childFrames: "nope" } },
  {
    frameTree: {
      frame: { id: 42 },
      childFrames: [null, { frame: { id: "x" } }, "str", { nope: 1 }, { frame: { id: "" } }],
    },
  },
  { frameTree: ["array"] },
  { frameTree: { childFrames: [{ frame: { id: "kid" } }] } },
];
for (const [index, value] of treeCases.entries()) {
  compare(`frame-ids-${index}`, () => frameIds(value));
}

const exceptionCases: CdpResult[] = [
  { exception: { description: "Boom happened" } },
  { exception: {}, text: "txt fallback" },
  { text: "only text" },
  {},
  { exception: { description: "" }, text: "after empty" },
  { exception: "not a record", text: "text wins" },
  { exception: { description: 9 }, text: "numeric desc" },
];
for (const [index, value] of exceptionCases.entries()) {
  compare(`exception-${index}`, () => exceptionDescription(value));
}

const textCases: Array<{ readonly actual: string; readonly expected: string; readonly exact?: boolean }> = [
  { actual: " Hello ", expected: "hello" },
  { actual: " Hello ", expected: "HELLO", exact: true },
  { actual: "Hello World", expected: "world", exact: true },
  { actual: "abc", expected: "d" },
  { actual: "", expected: "", exact: true },
  { actual: "abc", expected: "" },
  { actual: "  spaced out  ", expected: "SPACED" },
  { actual: "café", expected: "CAFÉ" },
];
for (const [index, entry] of textCases.entries()) {
  compare(`text-matches-${index}`, () => textMatches(entry.actual, entry.expected, entry.exact));
}

compare("session-gone-hit", () => isSessionGone(browserFailure(new Error("Session with given id not found: abc"))));
compare("session-gone-miss", () => isSessionGone(browserFailure(new Error("something else"))));
compare("session-gone-non-error", () => isSessionGone(browserFailure("Session with given id not found")));
compare("frame-gone-hit", () => isFrameGone(browserFailure(new Error("Frame with the given frameId is not found"))));
compare("frame-gone-session", () => isFrameGone(browserFailure(new Error("Session with given id not found"))));
compare("frame-gone-miss", () => isFrameGone(browserFailure(new Error("other failure"))));

compare("string-value-hit", () => stringValue("kept"));
compare("string-value-num", () => stringValue(42));
compare("string-value-null", () => stringValue(null));
compare("number-value-num", () => numberValue(3.5));
compare("number-value-str", () => numberValue("x"));
compare("number-value-null", () => numberValue(null));
compare("number-value-inf", () => numberValue(Number.POSITIVE_INFINITY));
compare("finite-number-hit", () => isFiniteNumber(3.5));
compare("finite-number-inf", () => isFiniteNumber(Number.POSITIVE_INFINITY));
compare("finite-number-nan", () => isFiniteNumber(Number.NaN));
compare("finite-number-str", () => isFiniteNumber("3.5"));

const clampCases: Array<{ readonly value: number; readonly minimum: number; readonly maximum: number }> = [
  { value: 5, minimum: 0, maximum: 10 },
  { value: -1, minimum: 0, maximum: 10 },
  { value: 11, minimum: 0, maximum: 10 },
  { value: 5, minimum: 10, maximum: 0 },
  { value: 0, minimum: 0, maximum: 0 },
  { value: 2.5, minimum: 0.5, maximum: 3.5 },
];
for (const [index, entry] of clampCases.entries()) {
  compare(`clamp-${index}`, () => clamp(entry.value, entry.minimum, entry.maximum));
}

compare("ax-wired-string", () => axValue({ value: "text" }));
compare("ax-wired-number", () => axValue({ value: 42 }));
compare("ax-wired-node", () => axValue({ role: "button" }));

delete process.env.OPENBOT_BROWSER_CDP_VALUES_DISABLED;
results.push({
  name: "direct-frame-ids",
  pass: JSON.stringify(browserCdpValuesOps.frameIdsNative(treeCases[0])) === '["root","a","c","b"]',
});
results.push({
  name: "direct-frame-root",
  pass:
    browserCdpValuesOps.frameRootIdNative(treeCases[0]) === "root" && browserCdpValuesOps.frameRootIdNative({}) === "",
});
results.push({
  name: "direct-ax-values",
  pass:
    browserCdpValuesOps.axValueNative({ value: "s" }) === "s" &&
    browserCdpValuesOps.axValueNative({ value: 42 }) === "42" &&
    browserCdpValuesOps.axValueNative({ value: 1.5 }) === "1.5" &&
    browserCdpValuesOps.axValueNative({ value: true }) === "true" &&
    browserCdpValuesOps.axValueNative({ value: false }) === "false" &&
    browserCdpValuesOps.axValueNative({ value: null }) === "" &&
    browserCdpValuesOps.axValueNative({}) === "" &&
    browserCdpValuesOps.axValueNative({ value: { nested: 1 } }) === "",
});
results.push({
  name: "direct-ax-numbers",
  pass:
    browserCdpValuesOps.axValueNative({ value: 1e21 }) === "1e+21" &&
    browserCdpValuesOps.axValueNative({ value: 1e-7 }) === "1e-7" &&
    browserCdpValuesOps.axValueNative({ value: -0 }) === "0" &&
    browserCdpValuesOps.axValueNative({ value: 9007199254740991 }) === "9007199254740991",
});
results.push({
  name: "direct-ax-unsafe-fallback",
  pass: browserCdpValuesOps.axValueNative({ value: 9007199254740992 }) === undefined,
});
results.push({
  name: "direct-string-number",
  pass:
    browserCdpValuesOps.stringValueNative("x") === "x" &&
    browserCdpValuesOps.stringValueNative(7) === "" &&
    browserCdpValuesOps.numberValueNative(2.5) === 2.5 &&
    browserCdpValuesOps.numberValueNative("no") === 0 &&
    browserCdpValuesOps.numberValueNative(null) === 0,
});
results.push({
  name: "direct-message-includes",
  pass:
    browserCdpValuesOps.messageIncludesNative(
      "Session with given id not found: 1",
      "Session with given id not found",
    ) === true &&
    browserCdpValuesOps.messageIncludesNative(null, "Session with given id not found") === false &&
    browserCdpValuesOps.messageIncludesNative("other", "Session with given id not found") === false,
});
process.env.OPENBOT_BROWSER_CDP_VALUES_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass:
    browserCdpValuesOps.frameIdsNative(treeCases[0]) === undefined &&
    browserCdpValuesOps.axValueNative({ value: 1 }) === undefined &&
    browserCdpValuesOps.messageIncludesNative("x", "x") === undefined,
});
delete process.env.OPENBOT_BROWSER_CDP_VALUES_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} browser-cdp-values case(s) differ. See ${join(outDir, "report.json")}`);
}
