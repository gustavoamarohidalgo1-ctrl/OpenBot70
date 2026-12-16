import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { controlIdentity, fallbackRole } from "../src/backend/browser-cdp-snapshot";
import { axValue, type CdpResult } from "../src/backend/browser-cdp-values";
import {
  type AxIdentityItem,
  axIdentityNative,
  type ControlIdentityItem,
  controlIdentityNative,
  fallbackRoleNative,
} from "../src/backend/browser-snapshot-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-identity-native-e2e");
const BINARY = resolve(
  import.meta.dirname,
  "../native/target/release",
  process.platform === "win32" ? "openbot-browser-snapshot.exe" : "openbot-browser-snapshot",
);

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

mkdirSync(OUT, { recursive: true });
if (!isFile(BINARY)) {
  const built = spawnSync(
    "cargo",
    [
      "build",
      "--release",
      "--manifest-path",
      resolve(import.meta.dirname, "../native/Cargo.toml"),
      "-p",
      "openbot-browser-snapshot",
    ],
    { stdio: "inherit" },
  );
  if (built.status !== 0) throw new Error("The browser snapshot binary did not build.");
}
process.env.OPENBOT_BROWSER_SNAPSHOT_PATH = BINARY;
delete process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED;

interface Entry {
  readonly name: string;
  readonly method: string;
  readonly count: number;
}

const entries: Entry[] = [];

const controlItems: ControlIdentityItem[] = [
  {
    node: { localName: "button", attributes: ["type", "submit"] },
    ax: { role: { value: "Button" }, name: { value: "Save changes" } },
    visibleText: "Ignored",
  },
  {
    node: { localName: "input", attributes: ["type", "checkbox", "aria-label", "Agree"] },
    ax: { ignored: true, role: { value: "link" }, name: { value: "No" } },
    visibleText: "",
  },
  {
    node: { localName: "a", attributes: ["href", "/next"] },
    ax: { role: { value: "" }, name: { value: "Named" } },
    visibleText: "",
  },
  {
    node: { localName: "div", attributes: ["role", "button", "aria-label", "Close dialog"] },
    ax: undefined,
    visibleText: "Visible text",
  },
  { node: { localName: "button" }, ax: undefined, visibleText: "Visible label" },
  { node: { localName: "input", attributes: ["type", "button", "value", "Send"] }, ax: undefined, visibleText: "" },
  {
    node: { localName: "input", attributes: ["type", "image", "alt", "Go", "value", ""] },
    ax: undefined,
    visibleText: "",
  },
  {
    node: { localName: "input", attributes: ["type", "text", "placeholder", "Search here", "title", "T"] },
    ax: undefined,
    visibleText: "",
  },
  { node: { localName: "select", attributes: ["multiple", ""] }, ax: undefined, visibleText: "Pick" },
  { node: { localName: "div", attributes: ["contenteditable", "true"] }, ax: undefined, visibleText: "Edit me" },
  { node: { localName: "button", attributes: ["role", "none"] }, ax: undefined, visibleText: "Plain" },
  { node: { localName: "a", attributes: ["role", "  LINK  extra"] }, ax: undefined, visibleText: "Jump" },
  {
    node: { localName: "button" },
    ax: { role: { value: "button" }, name: { value: "x".repeat(600) } },
    visibleText: "",
  },
  {
    node: { localName: "button" },
    ax: { role: { value: "button" }, name: { value: `${"é".repeat(498)}🎉tail` } },
    visibleText: "",
  },
  {
    node: { localName: "button" },
    ax: { role: { value: 123 }, name: { value: true } },
    visibleText: "",
  },
  { node: {}, ax: undefined, visibleText: "Text" },
];

const expectedControl = controlItems.map((item) => controlIdentity(item.node, item.ax, item.visibleText));
const nativeControl = await Effect.runPromise(controlIdentityNative(controlItems));
assert.notEqual(nativeControl, null, "the native control identity returned null");
assert.deepEqual(nativeControl, expectedControl, "the native control identities differ");
entries.push({ name: "control-identity-batch", method: "controlIdentity", count: controlItems.length });

const fallbackNodes: CdpResult[] = [
  { localName: "button" },
  { localName: "summary" },
  { localName: "a" },
  { localName: "select" },
  { localName: "select", attributes: ["multiple", "multiple"] },
  { localName: "textarea" },
  { localName: "div", attributes: ["contenteditable", ""] },
  { localName: "input", attributes: ["type", "checkbox"] },
  { localName: "input", attributes: ["type", "radio"] },
  { localName: "input", attributes: ["type", "range"] },
  { localName: "input", attributes: ["type", "number"] },
  { localName: "input", attributes: ["type", "submit"] },
  { localName: "input", attributes: ["type", "password"] },
  { localName: "input" },
  { localName: "div" },
  { localName: "div", attributes: ["role", "presentation"] },
  { nodeName: "BUTTON" },
  { localName: "input", attributes: ["type"] },
  { localName: "input", attributes: ["type", 5, "type", "radio"] },
  { localName: "div", attributes: ["role", "Switch", "aria-checked", "true"] },
];

const expectedRoles = fallbackNodes.map((node) => fallbackRole(node));
const nativeRoles = await Effect.runPromise(fallbackRoleNative(fallbackNodes));
assert.notEqual(nativeRoles, null, "the native fallback roles returned null");
assert.deepEqual(nativeRoles, expectedRoles, "the native fallback roles differ");
entries.push({ name: "fallback-role-batch", method: "fallbackRole", count: fallbackNodes.length });

function expectedAxIdentity(item: AxIdentityItem): { role: string; name: string } {
  return {
    role: item.ax ? axValue(item.ax.role).toLowerCase() || fallbackRole(item.node) : fallbackRole(item.node),
    name: item.ax ? axValue(item.ax.name).slice(0, 500) : "",
  };
}

const axItems: AxIdentityItem[] = [
  { node: { localName: "button" }, ax: undefined },
  { node: { localName: "a" }, ax: { role: { value: "Link" }, name: { value: "Read more" } } },
  {
    node: { localName: "input", attributes: ["type", "checkbox"] },
    ax: { role: { value: "" }, name: { value: "Agree" } },
  },
  { node: { localName: "div" }, ax: { role: { value: "tab" }, name: { value: "y".repeat(600) } } },
];

const expectedAx = axItems.map(expectedAxIdentity);
const nativeAx = await Effect.runPromise(axIdentityNative(axItems));
assert.notEqual(nativeAx, null, "the native ax identities returned null");
assert.deepEqual(nativeAx, expectedAx, "the native ax identities differ");
entries.push({ name: "ax-identity-batch", method: "axIdentity", count: axItems.length });

process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED = "1";
assert.equal(
  await Effect.runPromise(controlIdentityNative(controlItems)),
  null,
  "disabled native identity must return null",
);
assert.equal(
  await Effect.runPromise(fallbackRoleNative(fallbackNodes)),
  null,
  "disabled native roles must return null",
);
assert.equal(await Effect.runPromise(axIdentityNative(axItems)), null, "disabled native ax identity must return null");
delete process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED;
entries.push({ name: "disabled-returns-null", method: "all", count: 0 });

const report = { cases: entries.length, entries, binary: BINARY };
writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`browser-identity-native-e2e: ${entries.length} case groups passed\n`);
