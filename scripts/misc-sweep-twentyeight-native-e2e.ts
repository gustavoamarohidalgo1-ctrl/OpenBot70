import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spentWindowResetNative } from "../src/backend/agent/usage-limit-gate-native";
import { operations as browserCdpSnapshotOps } from "../src/backend/browser-cdp-snapshot-native";
import { operations as crmStoreOps } from "../src/backend/crm/crm-store-native";
import { operations as mcpOauthProviderOps } from "../src/backend/mcp-oauth-provider-native";
import { operations as whatsappEventsOps } from "../src/backend/messaging/whatsapp/whatsapp-events-native";
import { stringListNative } from "../src/backend/muse-daemon-client-native";
import { operations as opencodeConfigOps } from "../src/backend/opencode-config-native";
import { operations as providerUsageOps } from "../src/backend/provider-usage-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "misc-sweep-twentyeight-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(results, "json-array", crmStoreOps.jsonArrayNative("[1, 2]", "ids"), [1, 2]);
push(results, "json-array-not-array", crmStoreOps.jsonArrayNative("{}", "ids"), "error:Invalid SQLite column ids.");
push(results, "string-list", stringListNative(["a", 1, "b"]), ["a", "b"]);
push(
  results,
  "map-outside-strings",
  opencodeConfigOps.mapOutsideStringsNative([
    { text: "a,]", quoted: false },
    { text: '"keep,]"', quoted: true },
    { text: "b", quoted: false },
  ]),
  'a,]"keep,]"b',
);
push(
  results,
  "apply-change-edit",
  whatsappEventsOps.applyChangeNative({ hasMessageId: true, isRevoke: false, text: "hi" }),
  "edit",
);
push(
  results,
  "apply-change-forget",
  whatsappEventsOps.applyChangeNative({ hasMessageId: true, isRevoke: true, text: "" }),
  "forget",
);
push(
  results,
  "apply-change-none",
  whatsappEventsOps.applyChangeNative({ hasMessageId: false, isRevoke: true, text: "hi" }),
  "none",
);
push(
  results,
  "control-identity-ax",
  browserCdpSnapshotOps.controlIdentityNative({
    axUsable: true,
    axRoleLower: "button",
    fallbackRole: "generic",
    axName: "Press me",
    localIsInput: false,
    roleIsButton: false,
    attrValue: "",
    attrAlt: "",
    ariaLabel: "",
    visibleText: "visible",
    placeholder: "",
    title: "",
  }),
  { role: "button", name: "Press me" },
);
push(
  results,
  "control-identity-fallback",
  browserCdpSnapshotOps.controlIdentityNative({
    axUsable: false,
    axRoleLower: "",
    fallbackRole: "textbox",
    axName: "",
    localIsInput: true,
    roleIsButton: false,
    attrValue: "val",
    attrAlt: "alt",
    ariaLabel: "",
    visibleText: "",
    placeholder: "Type here",
    title: "",
  }),
  { role: "textbox", name: "Type here" },
);
push(
  results,
  "spent-window-reset",
  spentWindowResetNative({
    windows: [
      { usedPercent: 100, resetsAt: 5000 },
      { usedPercent: 50, resetsAt: 9000 },
      { usedPercent: 100, resetsAt: null },
    ],
    nowSeconds: 1000,
  }),
  5000,
);
push(
  results,
  "spent-window-reset-none",
  spentWindowResetNative({ windows: [{ usedPercent: 100, resetsAt: 900 }], nowSeconds: 1000 }),
  null,
);
push(
  results,
  "cursor-auth-file-linux",
  providerUsageOps.cursorAuthFileNative({
    platform: "linux",
    appData: "/appdata",
    home: "/home/u",
    xdgConfigHome: "/home/u/.config",
    separator: "/",
  }),
  "/home/u/.config/cursor/auth.json",
);
push(
  results,
  "cursor-auth-file-win",
  providerUsageOps.cursorAuthFileNative({
    platform: "win32",
    appData: "C:\\Users\\u\\AppData\\Roaming",
    home: "/home/u",
    xdgConfigHome: "/x",
    separator: "\\",
  }),
  "C:\\Users\\u\\AppData\\Roaming\\Cursor\\auth.json",
);
push(
  results,
  "without-null-fields",
  mcpOauthProviderOps.withoutNullFieldsNative([
    { key: "a", value: 1 },
    { key: "b", value: null },
    { key: "c", value: "x" },
  ]),
  [
    ["a", 1],
    ["c", "x"],
  ],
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
  throw new Error(`${report.failed} misc sweep twentyeight case(s) differ. See ${join(outDir, "report.json")}`);
}
