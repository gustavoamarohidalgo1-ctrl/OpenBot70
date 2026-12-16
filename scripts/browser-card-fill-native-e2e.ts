import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  type BrowserCardFieldDescription,
  cardFieldAccepts,
  cardFieldText,
  parseCardFieldDescription,
} from "../src/backend/browser-card-fill";
import {
  browserCardAcceptsNative,
  browserCardFieldTextNative,
  callNative,
  KIND_FIELDS,
} from "../src/backend/browser-card-fill-native";
import type { VaultCardSecret } from "../src/backend/vault-items";

function browserCardDescriptionKindsNative(record: DynamicRecord) {
  const result = callNative({ op: "descriptionKinds", record });
  if (!result || !KIND_FIELDS.every((field) => typeof result[field] === "boolean")) return undefined;
  return Object.fromEntries(KIND_FIELDS.map((field) => [field, result[field]]));
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-card-fill-native-e2e");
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

function description(overrides: Partial<BrowserCardFieldDescription> = {}): BrowserCardFieldDescription {
  return {
    connected: true,
    secure: true,
    origin: "https://example.test",
    tag: "input",
    type: "text",
    multiple: false,
    disabled: false,
    maxLength: -1,
    placeholder: "MM/YY",
    sendsGet: false,
    network: false,
    ...overrides,
  };
}

const card: VaultCardSecret = {
  number: "4111 1111-1111 1111",
  securityCode: "123",
  expMonth: 3,
  expYear: 2031,
  nameOnCard: "  Ada Lovelace  ",
};

const validRecord: DynamicRecord = {
  connected: true,
  secure: true,
  origin: "https://example.test",
  tag: "input",
  type: "text",
  multiple: false,
  disabled: false,
  maxLength: 19,
  placeholder: "MM/YY",
  sendsGet: false,
  network: true,
};

{
  const kinds = browserCardDescriptionKindsNative(validRecord);
  record("kinds:valid-record", kinds !== undefined && Object.values(kinds).every(Boolean), kinds !== undefined);
  const parsed = parseCardFieldDescription(validRecord);
  record(
    "kinds:wired-valid",
    parsed !== null && parsed.tag === "input" && parsed.maxLength === 19,
    kinds !== undefined,
  );
}

for (const field of ["connected", "origin", "maxLength", "placeholder"] as const) {
  const bad: DynamicRecord = { ...validRecord, [field]: field === "maxLength" ? "bad" : 42 };
  const kinds = browserCardDescriptionKindsNative(bad);
  record(`kinds:bad-${field}`, kinds?.[field] === false, kinds !== undefined);
  record(`kinds:wired-bad-${field}`, parseCardFieldDescription(bad) === null, kinds !== undefined);
}

record("kinds:non-record-fallback", browserCardDescriptionKindsNative({ connected: "yes" })?.connected === false, true);
record("kinds:wired-non-record", parseCardFieldDescription("x") === null, false);

interface AcceptCase {
  readonly name: string;
  readonly field: Parameters<typeof cardFieldAccepts>[0];
  readonly tag: string;
  readonly type: string;
  readonly multiple: boolean;
  readonly expected: boolean;
}

const acceptCases: AcceptCase[] = [
  { name: "select-month", field: "expMonth", tag: "select", type: "", multiple: false, expected: true },
  { name: "select-year", field: "expYear", tag: "select", type: "", multiple: false, expected: true },
  { name: "select-number", field: "number", tag: "select", type: "", multiple: false, expected: false },
  { name: "select-multiple", field: "expMonth", tag: "select", type: "", multiple: true, expected: false },
  { name: "input-text", field: "number", tag: "input", type: "text", multiple: false, expected: true },
  { name: "input-password", field: "securityCode", tag: "input", type: "password", multiple: false, expected: true },
  { name: "input-checkbox", field: "number", tag: "input", type: "checkbox", multiple: false, expected: false },
  { name: "other-tag", field: "number", tag: "textarea", type: "text", multiple: false, expected: false },
];

for (const entry of acceptCases) {
  const native = browserCardAcceptsNative(entry.field, entry.tag, entry.type, entry.multiple);
  record(`accept:${entry.name}`, native === entry.expected, native !== undefined);
  const wired = cardFieldAccepts(
    entry.field,
    description({ tag: entry.tag, type: entry.type, multiple: entry.multiple }),
  );
  record(`accept-wired:${entry.name}`, wired === entry.expected, native !== undefined);
}

function textFor(field: Parameters<typeof cardFieldText>[0], desc: BrowserCardFieldDescription): string | null {
  return cardFieldText(field, card, desc);
}

record("text:number-digits", textFor("number", description()) === "4111111111111111", true);
record("text:security-code", textFor("securityCode", description()) === "123", true);
record("text:name-trimmed", textFor("nameOnCard", description()) === "Ada Lovelace", true);
record("text:month-padded", textFor("expMonth", description()) === "03", true);
record("text:year-full", textFor("expYear", description({ maxLength: -1 })) === "2031", true);
record("text:year-short-by-length", textFor("expYear", description({ maxLength: 2 })) === "31", true);
record("text:year-short-by-placeholder", textFor("expYear", description({ placeholder: "YY" })) === "31", true);
record("text:expiry-default", textFor("expiry", description()) === "03/31", true);
record("text:expiry-max4", textFor("expiry", description({ maxLength: 4, placeholder: "" })) === "0331", true);
record("text:expiry-max6", textFor("expiry", description({ maxLength: 6, placeholder: "" })) === "032031", true);
record("text:expiry-max7", textFor("expiry", description({ maxLength: 7, placeholder: "" })) === "03/2031", true);
record("text:expiry-letter-short", textFor("expiry", description({ placeholder: "MM/YY" })) === "03/31", true);
record("text:expiry-letter-full", textFor("expiry", description({ placeholder: "MM/YYYY" })) === "03/2031", true);
record("text:expiry-digit-short", textFor("expiry", description({ placeholder: "12/34" })) === "03/31", true);
record("text:expiry-digit-full", textFor("expiry", description({ placeholder: "12/2034" })) === "03/2031", true);

{
  const emptyCard: VaultCardSecret = {
    number: "no digits",
    securityCode: "",
    expMonth: 3,
    expYear: 2031,
    nameOnCard: "   ",
  };
  record("text:empty-number-null", cardFieldText("number", emptyCard, description()) === null, true);
  record("text:empty-code-null", cardFieldText("securityCode", emptyCard, description()) === null, true);
  record("text:blank-name-null", cardFieldText("nameOnCard", emptyCard, description()) === null, true);
}

record(
  "text-nonascii-fallback",
  browserCardFieldTextNative({
    field: "nameOnCard",
    number: "4111",
    securityCode: "123",
    nameOnCard: "Café",
    expMonth: 3,
    expYear: 2031,
    maxLength: -1,
    placeholder: "MM/YY",
  }) === undefined,
  false,
);
record(
  "text-nonascii-wired",
  cardFieldText("nameOnCard", { ...card, nameOnCard: "Café Owner" }, description()) === "Café Owner",
  false,
);

process.env.OPENBOT_BROWSER_CARD_FILL_DISABLED = "1";
record(
  "disabled-env:text-fallback",
  browserCardFieldTextNative({
    field: "number",
    number: "4111",
    securityCode: "123",
    nameOnCard: "Ada",
    expMonth: 3,
    expYear: 2031,
    maxLength: -1,
    placeholder: "MM/YY",
  }) === undefined,
  false,
);
record("disabled-env:wired-fallback", textFor("number", description()) === "4111111111111111", false);
delete process.env.OPENBOT_BROWSER_CARD_FILL_DISABLED;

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
  throw new Error(`${report.failed} browser card fill case(s) differ. See ${join(outDir, "report.json")}`);
}
